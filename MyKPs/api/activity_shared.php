<?php

function activityJson($value) {
    return json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

function activityQualityColor($quality) {
    $colors = [1 => '#8b949e', 2 => '#3fb950', 3 => '#388bfd', 4 => '#a371f7', 5 => '#f0883e'];
    return $colors[max(1, min(5, (int)$quality))] ?? $colors[1];
}

function activityRewardDefinitions(PDO $pdo, $rewards) {
    $codes = array_values(array_unique(array_filter(array_map(function ($reward) {
        return (string)($reward['code'] ?? '');
    }, $rewards))));
    if (!$codes) return [];
    $placeholders = implode(',', array_fill(0, count($codes), '?'));
    $stmt = $pdo->prepare("SELECT code, name, description, icon, quality FROM Act_prop_def WHERE status = 1 AND code IN ($placeholders)");
    $stmt->execute($codes);
    $definitions = [];
    foreach ($stmt->fetchAll() as $definition) {
        $definitions[$definition['code']] = $definition;
    }
    return $definitions;
}

function activitySubjectDisplayMap(PDO $pdo, $userId) {
    $stmt = $pdo->prepare('SELECT subjects FROM AppConfig WHERE userid = ? AND id = ? LIMIT 1');
    $stmt->execute([$userId, 'main']);
    $subjects = json_decode((string)$stmt->fetchColumn(), true);
    $map = [];
    if (is_array($subjects)) {
        foreach ($subjects as $subject) {
            $key = trim((string)($subject['key'] ?? ''));
            if ($key === '' || in_array(strtolower($key), ['others', 'enjoy'], true)) continue;
            $map[$key] = (string)($subject['displayName'] ?? $key);
        }
    }
    return $map;
}

function activityGetUserPropQuantity(PDO $pdo, $userId, $code) {
    $stmt = $pdo->prepare('SELECT mp.quantity FROM Act_myprops mp JOIN Act_prop_def pd ON pd.id = mp.prop_id WHERE mp.userid = ? AND pd.code = ? AND pd.status = 1 LIMIT 1');
    $stmt->execute([$userId, $code]);
    $quantity = $stmt->fetchColumn();
    return $quantity === false ? 0 : max(0, (int)$quantity);
}

function activityGetBag(PDO $pdo, $userId) {
    $stmt = $pdo->prepare('SELECT pd.code, pd.name, pd.description, pd.icon, pd.quality, pd.type_id, mp.quantity FROM Act_myprops mp JOIN Act_prop_def pd ON pd.id = mp.prop_id WHERE mp.userid = ? AND mp.quantity > 0 AND pd.status = 1 AND pd.type_id <> 6 ORDER BY pd.quality DESC, pd.name ASC');
    $stmt->execute([$userId]);
    return array_map(function ($item) {
        $item['quality'] = max(1, min(5, (int)$item['quality']));
        $item['quantity'] = max(0, (int)$item['quantity']);
        $item['type_id'] = (int)$item['type_id'];
        $item['color'] = activityQualityColor($item['quality']);
        return $item;
    }, $stmt->fetchAll());
}

function activityGetProgress(PDO $pdo, $userId, $start, $end) {
    $logs = $pdo->prepare('SELECT l.start_time, l.end_time, k.subject, k.name FROM ToTaLLog l JOIN KPs k ON k.userid = l.userid AND k.uniqueId = l.kpsid AND (k.deleted = 0 OR k.deleted IS NULL) WHERE l.userid = ? AND l.end_time IS NOT NULL AND l.start_time >= ? AND l.start_time < ? ORDER BY l.start_time');
    $logs->execute([$userId, $start, $end]);
    $sessions = [];
    foreach ($logs->fetchAll() as $row) {
        $sessionStart = (new DateTimeImmutable($row['start_time'], new DateTimeZone('UTC')))->getTimestamp();
        $sessionEnd = (new DateTimeImmutable($row['end_time'], new DateTimeZone('UTC')))->getTimestamp();
        if ($sessionEnd <= $sessionStart) continue;
        $sessions[] = ['start' => $sessionStart, 'end' => $sessionEnd, 'minutes' => ($sessionEnd - $sessionStart) / 60, 'subject' => (string)($row['subject'] ?? ''), 'name' => (string)($row['name'] ?? '')];
    }
    $plans = $pdo->prepare('SELECT p.date, p.category AS subject, p.tag, p.status FROM DailyPlans p WHERE p.userid = ? AND p.date >= ? AND p.date < ? AND (p.deleted = 0 OR p.deleted IS NULL)');
    $startDate = (new DateTimeImmutable($start, new DateTimeZone('UTC')))->setTimezone(new DateTimeZone('Asia/Shanghai'))->format('Y-m-d');
    $endDate = (new DateTimeImmutable($end, new DateTimeZone('UTC')))->setTimezone(new DateTimeZone('Asia/Shanghai'))->format('Y-m-d');
    $plans->execute([$userId, $startDate, $endDate]);
    $planRows = $plans->fetchAll();
    return ['sessions' => $sessions, 'plans' => $planRows];
}

function activityPlanCompletionRate($plans, $condition = []) {
    $matching = array_filter($plans, function ($plan) use ($condition) {
        return empty($condition['subject']) || (string)$plan['subject'] === (string)$condition['subject'];
    });
    if (!$matching) return 0;
    $score = 0.0;
    foreach ($matching as $plan) {
        if ((string)$plan['status'] === '1') $score += 1.0;
        elseif ((string)$plan['status'] === '0') $score += 0.5;
    }
    return (int)floor($score * 100 / count($matching));
}

function activityRewardView(PDO $pdo, $rewards) {
    $definitions = activityRewardDefinitions($pdo, $rewards);
    $result = [];
    foreach ($rewards as $reward) {
        $code = (string)($reward['code'] ?? '');
        if ($code === '') continue;
        $definition = $definitions[$code] ?? [];
        $quantity = max(1, (int)($reward['quantity'] ?? 1));
        $quality = max(1, min(5, (int)($definition['quality'] ?? $reward['quality'] ?? 1)));
        $name = (string)($definition['name'] ?? $reward['name'] ?? $code);
        $result[] = ['code' => $code, 'name' => $name, 'description' => (string)($definition['description'] ?? $reward['description'] ?? ''), 'icon' => (string)($definition['icon'] ?? $reward['icon'] ?? ''), 'quality' => $quality, 'color' => activityQualityColor($quality), 'quantity' => $quantity, 'text' => $quantity . ' x ' . $name];
    }
    return $result;
}
