<?php
require_once __DIR__ . '/config.php';
require_once __DIR__ . '/activity_shared.php';
header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] !== 'GET' && $_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed']);
    exit;
}

$userId = authenticate();
$pdo = getDB();
$configPath = __DIR__ . '/../dailyactivity/lodestar.json';
$config = json_decode((string)file_get_contents($configPath), true);
if (!is_array($config)) throw new RuntimeException('Invalid Lodestar configuration');

$utc = new DateTimeZone('UTC');
$timezone = new DateTimeZone('Asia/Shanghai');
$now = new DateTimeImmutable('now', $utc);
$localNow = $now->setTimezone($timezone);
$monthStart = $localNow->modify('first day of this month')->setTime(5, 0, 0);
if ($localNow < $monthStart) $monthStart = $monthStart->modify('-1 month');
$monthEnd = $monthStart->modify('+1 month');
$dayStart = $localNow->setTime(5, 0, 0);
if ($localNow < $dayStart) $dayStart = $dayStart->modify('-1 day');
$dayEnd = $dayStart->modify('+1 day');

function lodestarConditionText($condition, $subjectNames) {
    $subject = !empty($condition['subject']) ? ($subjectNames[(string)$condition['subject']] ?? $condition['subject']) : '';
    if (($condition['type'] ?? '') === 'cumulative') return 'Study ' . $subject . ' for ' . (int)$condition['duration_min'] . ' minutes';
    if (($condition['type'] ?? '') === 'fulfillment_total') return 'Reach ' . (int)$condition['relative_rate'] . '% total plan completion';
    return (string)($condition['description'] ?? 'Complete this activity');
}

function lodestarProgress($condition, $progress) {
    $type = $condition['type'] ?? '';
    if ($type === 'check_in') return ['current' => 1, 'target' => 1, 'completed' => true];
    if ($type === 'cumulative') {
        $minutes = 0;
        foreach ($progress['sessions'] as $session) {
            if (strtolower(trim((string)$session['subject'])) === 'enjoy') continue;
            if (!empty($condition['subject']) && $session['subject'] !== $condition['subject']) continue;
            $minutes += $session['minutes'];
        }
        $target = max(1, (int)$condition['duration_min']);
        return ['current' => (int)floor($minutes), 'target' => $target, 'completed' => $minutes >= $target];
    }
    if ($type === 'fulfillment_total') {
        $current = activityPlanCompletionRate($progress['plans']);
        $target = max(1, (int)$condition['relative_rate']);
        return ['current' => $current, 'target' => $target, 'completed' => $current >= $target];
    }
    return ['current' => 0, 'target' => 1, 'completed' => false, 'unsupported' => true];
}

function lodestarCustomProgress($condition, $progress) {
    return null;
}

function lodestarView(PDO $pdo, $userId, $period, $items, $start, $end, $periodStart, $subjectNames) {
    $progress = activityGetProgress($pdo, $userId, $start->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s'), $end->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s'));
    $view = [];
    foreach ($items as $item) {
        $status = lodestarProgress($item, $progress);
        if (!empty($status['unsupported'])) {
            $customStatus = lodestarCustomProgress($item, $progress);
            if (is_array($customStatus)) $status = $customStatus;
        }
        $claimKey = lodestarTaskKey($period, $periodStart, $item['id']);
        $claimed = $pdo->prepare('SELECT is_completed FROM Act_task WHERE userid = ? AND period_type = ? AND task_type = ? LIMIT 1');
        $claimed->execute([$userId, 'lodestar_' . $period, $claimKey]);
        $view[] = ['id' => (string)$item['id'], 'title' => (string)$item['title'], 'description' => lodestarConditionText($item, $subjectNames), 'type' => (string)$item['type'], 'current' => $status['current'], 'target' => $status['target'], 'progress_text' => $status['current'] . '/' . $status['target'], 'completed' => $status['completed'], 'unsupported' => !empty($status['unsupported']), 'claimed' => (int)$claimed->fetchColumn() === 1, 'rewards' => activityRewardView($pdo, $item['rewards'] ?? [])];
    }
    return $view;
}

function lodestarTaskKey($period, $periodStart, $itemId) {
    return 'lodestar:' . $period . ':' . $periodStart->format('Y-m-d') . ':' . $itemId;
}

function claimLodestar(PDO $pdo, $userId, $period, $item, $periodStart, $periodEnd, $completed) {
    if (!$completed) throw new RuntimeException('Complete this activity first');
    $key = lodestarTaskKey($period, $periodStart, $item['id']);
    $pdo->beginTransaction();
    try {
        $lock = $pdo->prepare('SELECT id, is_completed FROM Act_task WHERE userid = ? AND period_type = ? AND task_type = ? LIMIT 1 FOR UPDATE');
        $lock->execute([$userId, 'lodestar_' . $period, $key]);
        $task = $lock->fetch();
        if ($task && (int)$task['is_completed'] === 1) { $pdo->commit(); return false; }
        if (!$task) {
            $insert = $pdo->prepare('INSERT INTO Act_task (userid, period_type, task_start, expires_at, task_type, config, is_completed) VALUES (?, ?, ?, ?, ?, ?, 1)');
            $insert->execute([$userId, 'lodestar_' . $period, $periodStart->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s'), $periodEnd->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s'), $key, activityJson($item)]);
        } else {
            $update = $pdo->prepare('UPDATE Act_task SET is_completed = 1 WHERE id = ?');
            $update->execute([$task['id']]);
        }
        foreach (activityRewardView($pdo, $item['rewards'] ?? []) as $reward) {
            $prop = $pdo->prepare('SELECT id FROM Act_prop_def WHERE code = ? AND status = 1 LIMIT 1');
            $prop->execute([$reward['code']]);
            $propId = $prop->fetchColumn();
            if ($propId === false) throw new RuntimeException('Reward definition is missing: ' . $reward['code']);
            $owned = $pdo->prepare('SELECT quantity FROM Act_myprops WHERE userid = ? AND prop_id = ? FOR UPDATE');
            $owned->execute([$userId, $propId]);
            $before = $owned->fetchColumn();
            $before = $before === false ? 0 : (int)$before;
            $upsert = $pdo->prepare('INSERT INTO Act_myprops (userid, prop_id, quantity) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE quantity = quantity + VALUES(quantity)');
            $upsert->execute([$userId, $propId, $reward['quantity']]);
            $log = $pdo->prepare('INSERT INTO Act_prop_log (userid, prop_id, change_type, change_quantity, before_quantity, reason, ref_id) VALUES (?, ?, 1, ?, ?, ?, ?)');
            $log->execute([$userId, $propId, $reward['quantity'], $before, 'lodestar_' . $period, $key]);
        }
        $pdo->commit();
        return true;
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $error;
    }
}

try {
    $subjectNames = activitySubjectDisplayMap($pdo, $userId);
    $action = $_GET['action'] ?? 'view';
    if ($action === 'bag') { echo json_encode(['items' => activityGetBag($pdo, $userId)], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); exit; }
    $daily = lodestarView($pdo, $userId, 'daily', $config['daily'] ?? [], $dayStart, $dayEnd, $dayStart, $subjectNames);
    $monthly = lodestarView($pdo, $userId, 'monthly', $config['monthly'] ?? [], $monthStart, $monthEnd, $monthStart, $subjectNames);
    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        $input = json_decode(file_get_contents('php://input'), true) ?: [];
        $period = ($input['period'] ?? '') === 'monthly' ? 'monthly' : 'daily';
        $items = $period === 'monthly' ? ($config['monthly'] ?? []) : ($config['daily'] ?? []);
        $item = null;
        foreach ($items as $candidate) if ((string)($candidate['id'] ?? '') === (string)($input['id'] ?? '')) $item = $candidate;
        if (!$item) throw new RuntimeException('Unknown Lodestar activity');
        $current = $period === 'monthly' ? $monthly : $daily;
        $periodStart = $period === 'monthly' ? $monthStart : $dayStart;
        $periodEnd = $period === 'monthly' ? $monthEnd : $dayEnd;
        foreach ($current as $view) if ($view['id'] === $item['id'] && $view['completed']) { $claimed = claimLodestar($pdo, $userId, $period, $item, $periodStart, $periodEnd, true); echo json_encode(['claimed' => $claimed, 'rewards' => activityRewardView($pdo, $item['rewards'] ?? [])], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); exit; }
        throw new RuntimeException('Complete this activity first');
    }
    echo json_encode(['activity' => ['id' => $config['id'], 'title' => $config['title'], 'description' => $config['description'], 'landscape_image' => $config['landscape_image'], 'portrait_image' => $config['portrait_image'], 'activity_token' => activityGetUserPropQuantity($pdo, $userId, $config['currency_code']), 'parameter' => activityGetUserPropQuantity($pdo, $userId, 'parameter'), 'daily' => $daily, 'monthly' => $monthly]], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
} catch (Throwable $error) {
    http_response_code(500);
    echo json_encode(['error' => $error->getMessage()]);
}
