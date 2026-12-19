<?php
require_once 'config.php';
header('Content-Type: application/json; charset=utf-8');

$user_id = authenticate();
$action  = $_GET['action'] ?? '';
$method  = $_SERVER['REQUEST_METHOD'];
$pdo     = getDB();
function getChinaBusinessDate() {
    $now = new DateTimeImmutable('now', new DateTimeZone('Asia/Shanghai'));
    if ((int)$now->format('G') < 5) {
        $now = $now->modify('-1 day');
    }
    return $now->format('Y-m-d');
}

function getUtcBusinessDayBoundary($date) {
    if (!is_string($date) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) {
        return null;
    }
    $china = new DateTimeZone('Asia/Shanghai');
    $local = DateTimeImmutable::createFromFormat('!Y-m-d', $date, $china);
    $errors = DateTimeImmutable::getLastErrors();
    if (!$local || ($errors && ($errors['warning_count'] || $errors['error_count'])) || $local->format('Y-m-d') !== $date) {
        return null;
    }
    return $local->setTime(5, 0)->setTimezone(new DateTimeZone('UTC'));
}

function getSubjectDisplayMap($pdo, $user_id) {
    $stmt = $pdo->prepare("SELECT subjects FROM AppConfig WHERE userid = ? AND id = 'main'");
    $stmt->execute([$user_id]);
    $json = $stmt->fetchColumn();
    $map = [];
    if ($json) {
        $config = json_decode($json, true);
        if (is_array($config)) {
            foreach ($config as $item) {
                if (isset($item['key'])) {
                    $map[$item['key']] = $item['displayName'] ?? $item['key'];
                }
            }
        }
    }
    return $map;
}

function getLogSummary($pdo, $user_id, $startBoundary, $endExclusive) {
    $start = $startBoundary->format('Y-m-d H:i:s');
    $end = $endExclusive->format('Y-m-d H:i:s');
    $durationSql = 'GREATEST(1, ROUND(TIMESTAMPDIFF(MICROSECOND, t.start_time, t.end_time) / 60000000))';

    $summarySql = "SELECT DATE(DATE_ADD(t.start_time, INTERVAL 3 HOUR)) AS business_date,
                          COALESCE(NULLIF(k.subject, ''), 'other') AS subject,
                          COALESCE(k.name, 'Unknown') AS kps_name,
                          SUM($durationSql) AS duration_minutes
                   FROM ToTaLLog t
                   JOIN KPs k ON t.kpsid = k.uniqueId AND t.userid = k.userid
                   WHERE t.userid = ? AND t.end_time IS NOT NULL
                     AND t.start_time >= ? AND t.start_time < ?
                   GROUP BY business_date, subject, t.kpsid, k.name";
    $summaryStmt = $pdo->prepare($summarySql);
    $summaryStmt->execute([$user_id, $start, $end]);

    $byDate = [];
    $enjoyByDate = [];
    $byCategory = [];
    $byKp = [];
    $kpSubjectMap = [];
    foreach ($summaryStmt->fetchAll(PDO::FETCH_ASSOC) as $row) {
        $date = $row['business_date'];
        $subject = (string)$row['subject'];
        $name = (string)$row['kps_name'];
        $minutes = (int)$row['duration_minutes'];
        $isEnjoy = strtolower($subject) === 'enjoy';
        if ($isEnjoy) {
            $enjoyByDate[$date] = ($enjoyByDate[$date] ?? 0) + $minutes;
        } else {
            $byDate[$date] = ($byDate[$date] ?? 0) + $minutes;
            $byKp[$name] = ($byKp[$name] ?? 0) + $minutes;
            if (!isset($kpSubjectMap[$name])) $kpSubjectMap[$name] = $subject;
        }
        $byCategory[$subject] = ($byCategory[$subject] ?? 0) + $minutes;
    }

    // Keep the 144 ten-minute chart buckets compact: only timestamps and subject are
    // read here; the full session records are never sent to the browser.
    $logsSql = "SELECT t.start_time, t.end_time, COALESCE(NULLIF(k.subject, ''), 'other') AS subject
                FROM ToTaLLog t
                JOIN KPs k ON t.kpsid = k.uniqueId AND t.userid = k.userid
                WHERE t.userid = ? AND t.end_time IS NOT NULL
                  AND t.start_time >= ? AND t.start_time < ?";
    $logsStmt = $pdo->prepare($logsSql);
    $logsStmt->execute([$user_id, $start, $end]);
    $activeTime = ['learningMinutes' => array_fill(0, 144, 0), 'enjoyMinutes' => array_fill(0, 144, 0)];
    $timezone = new DateTimeZone('Asia/Shanghai');
    while (($row = $logsStmt->fetch(PDO::FETCH_ASSOC)) !== false) {
        $startTime = (new DateTimeImmutable($row['start_time'], new DateTimeZone('UTC')))->setTimezone($timezone);
        $endTime = (new DateTimeImmutable($row['end_time'], new DateTimeZone('UTC')))->setTimezone($timezone);
        if ($endTime <= $startTime) $endTime = $startTime->modify('+1 minute');
        $bucketName = strtolower((string)$row['subject']) === 'enjoy' ? 'enjoyMinutes' : 'learningMinutes';
        $startMs = ((int)$startTime->format('U') * 1000) + (int)$startTime->format('v');
        $endMs = ((int)$endTime->format('U') * 1000) + (int)$endTime->format('v');
        $day = new DateTimeImmutable($startTime->format('Y-m-d'), $timezone);
        $lastDay = new DateTimeImmutable($endTime->format('Y-m-d'), $timezone);
        while ($day <= $lastDay) {
            $dayStartMs = (int)$day->format('U') * 1000;
            $dayEndMs = $dayStartMs + 86400000;
            $segmentStart = max($startMs, $dayStartMs);
            $segmentEnd = min($endMs, $dayEndMs);
            if ($segmentEnd > $segmentStart) {
                if ($segmentStart === $dayStartMs && $segmentEnd === $dayEndMs) {
                    for ($slot = 0; $slot < 144; $slot++) $activeTime[$bucketName][$slot] += 10;
                } else {
                    $firstSlot = (int)floor(($segmentStart - $dayStartMs) / 600000);
                    $lastSlot = (int)floor(($segmentEnd - 1 - $dayStartMs) / 600000);
                    for ($slot = $firstSlot; $slot <= $lastSlot; $slot++) {
                        $slotStart = $dayStartMs + $slot * 600000;
                        $overlap = min($segmentEnd, $slotStart + 600000) - max($segmentStart, $slotStart);
                        if ($overlap > 0) $activeTime[$bucketName][$slot] += $overlap / 60000;
                    }
                }
            }
            $day = $day->modify('+1 day');
        }
    }

    return [
        'summaryVersion' => 1,
        'byDate' => $byDate,
        'enjoyByDate' => $enjoyByDate,
        'byCategory' => $byCategory,
        'byKp' => $byKp,
        'kpSubjectMap' => $kpSubjectMap,
        'activeTime' => $activeTime
    ];
}

function stopTimer($pdo, $user_id, $timerId) {
    $sql = "SELECT id, kpsid, start_time FROM ToTaLLog WHERE id = ? AND userid = ? AND end_time IS NULL";
    $stmt = $pdo->prepare($sql);
    $stmt->execute([$timerId, $user_id]);
    $timer = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$timer) {
        return ['success' => false, 'error' => 'Timer not found or already stopped'];
    }

    $endTime = gmdate('Y-m-d H:i:s.v');
    $start   = new DateTime($timer['start_time']);
    $end     = new DateTime($endTime);
    $diff    = max(0, $end->getTimestamp() - $start->getTimestamp()); // 秒数

    $updateSql = "UPDATE ToTaLLog SET end_time = ? WHERE id = ?";
    $updateStmt = $pdo->prepare($updateSql);
    $updateStmt->execute([$endTime, $timerId]);
    $upsertSql = "INSERT INTO ToTaL (userid, kpsid, alltime) VALUES (?, ?, ?)
                  ON DUPLICATE KEY UPDATE alltime = alltime + ?";
    $upsertStmt = $pdo->prepare($upsertSql);
    $upsertStmt->execute([$user_id, $timer['kpsid'], $diff, $diff]);
    $totalSql = "SELECT alltime FROM ToTaL WHERE userid = ? AND kpsid = ?";
    $totalStmt = $pdo->prepare($totalSql);
    $totalStmt->execute([$user_id, $timer['kpsid']]);
    $total = $totalStmt->fetchColumn();

    return ['success' => true, 'duration' => $diff, 'totalTime' => (int)$total];
}

try {
    switch ($action) {
        case 'getLogs':
    $start = $_GET['start'] ?? '';
    $end   = $_GET['end'] ?? '';
    if (!$start || !$end) {
        echo json_encode(['error' => 'start and end required']);
        exit;
    }
    $startBoundary = getUtcBusinessDayBoundary($start);
    $endBoundary = getUtcBusinessDayBoundary($end);
    if (!$startBoundary || !$endBoundary || $start > $end) {
        http_response_code(400);
        echo json_encode(['error' => 'Invalid date range']);
        exit;
    }
    $endExclusive = $endBoundary->modify('+1 day');
    if (($_GET['summary'] ?? '') === '1') {
        echo json_encode(getLogSummary($pdo, $user_id, $startBoundary, $endExclusive), JSON_UNESCAPED_UNICODE);
        break;
    }
    $sql = "SELECT t.start_time, t.end_time, k.subject, k.name, k.uniqueId
            FROM ToTaLLog t
            JOIN KPs k ON t.kpsid = k.uniqueId AND t.userid = k.userid
            WHERE t.userid = ?
              AND t.end_time IS NOT NULL
              AND t.start_time >= ? AND t.start_time < ?
            ORDER BY t.start_time ASC";
    $stmt = $pdo->prepare($sql);
    $stmt->execute([$user_id, $startBoundary->format('Y-m-d H:i:s'), $endExclusive->format('Y-m-d H:i:s')]);
    $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);

    $map = getSubjectDisplayMap($pdo, $user_id);
    $result = [];
    foreach ($rows as $row) {
        $result[] = [
            's' => $map[$row['subject']] ?? $row['subject'],
            'k' => $row['name'] ?? 'Unknown',
            'a' => (new DateTime($row['start_time'], new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z'),
            'b' => (new DateTime($row['end_time'], new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z')
        ];
    }
    echo json_encode($result);
    break;
        case 'getAllKPS':
            $configSql = "SELECT subjects FROM AppConfig WHERE userid = ? AND id = 'main'";
            $configStmt = $pdo->prepare($configSql);
            $configStmt->execute([$user_id]);
            $configJson = $configStmt->fetchColumn();

            $result = [];
            if ($configJson) {
                $subjects = json_decode($configJson, true);
                if (is_array($subjects) && !empty($subjects)) {
                    $allKpsIds = [];
                    $subjectMap = [];
                    foreach ($subjects as $subject) {
                        $key = $subject['key'] ?? '';
                        $displayName = $subject['displayName'] ?? $key;
                        $kpsIds = $subject['kps'] ?? [];
                        if (!empty($key) && !empty($kpsIds)) {
                            $subjectMap[$key] = [
                                'displayName' => $displayName,
                                'kpsIds' => $kpsIds
                            ];
                            $allKpsIds = array_merge($allKpsIds, $kpsIds);
                        }
                    }

                    if (!empty($allKpsIds)) {
                        $allKpsIds = array_unique($allKpsIds);
                        $placeholders = implode(',', array_fill(0, count($allKpsIds), '?'));
                        $sql = "SELECT uniqueId, subject, name, clickCount 
                                FROM KPs 
                                WHERE userid = ? AND uniqueId IN ($placeholders) AND deleted = 0";
                        $stmt = $pdo->prepare($sql);
                        $params = array_merge([$user_id], $allKpsIds);
                        $stmt->execute($params);
                        $kpsList = $stmt->fetchAll(PDO::FETCH_ASSOC);

                        $kpsMap = [];
                        foreach ($kpsList as $kps) {
                            $kpsMap[$kps['uniqueId']] = $kps;
                        }

                        foreach ($subjectMap as $key => $info) {
                            $groupKps = [];
                            foreach ($info['kpsIds'] as $kpsId) {
                                if (isset($kpsMap[$kpsId])) {
                                    $groupKps[] = $kpsMap[$kpsId];
                                }
                            }
                            if (!empty($groupKps)) {
                                $result[] = [
                                    'subjectKey'  => $key,
                                    'displayName' => $info['displayName'],
                                    'kps'         => $groupKps
                                ];
                            }
                        }
                    }
                }
            }
            echo json_encode($result);
            break;
        case 'getCurrentTimer':
            $sql = "SELECT t.id, t.kpsid, t.start_time, k.subject AS subjectKey, k.name AS kpsName
                    FROM ToTaLLog t
                    JOIN KPs k ON t.kpsid = k.uniqueId AND t.userid = k.userid
                    WHERE t.userid = ? AND t.end_time IS NULL";
            $stmt = $pdo->prepare($sql);
            $stmt->execute([$user_id]);
            $timer = $stmt->fetch(PDO::FETCH_ASSOC);
            if ($timer) {
$dt = new DateTime($timer['start_time'], new DateTimeZone('UTC'));
$timer['start_time'] = $dt->format('Y-m-d\TH:i:s.v\Z');
                $map = getSubjectDisplayMap($pdo, $user_id);
                $timer['displayName'] = $map[$timer['subjectKey']] ?? $timer['subjectKey'];
                echo json_encode($timer, JSON_UNESCAPED_UNICODE);
            } else {
                echo json_encode(null);
            }
            break;
        case 'start':
            if ($method !== 'POST') {
                http_response_code(405);
                echo json_encode(['error' => 'Method not allowed']);
                exit;
            }
            $input = json_decode(file_get_contents('php://input'), true);
            $kpsId = $input['kpsId'] ?? null;
            if (!$kpsId) {
                echo json_encode(['error' => 'Missing kpsId']);
                exit;
            }
            $sql = "SELECT 1 FROM KPs WHERE userid = ? AND uniqueId = ? AND deleted = 0";
            $stmt = $pdo->prepare($sql);
            $stmt->execute([$user_id, $kpsId]);
            if (!$stmt->fetchColumn()) {
                echo json_encode(['error' => 'KPS not found']);
                exit;
            }
            $activeSql = "SELECT id FROM ToTaLLog WHERE userid = ? AND end_time IS NULL";
            $activeStmt = $pdo->prepare($activeSql);
            $activeStmt->execute([$user_id]);
            $activeId = $activeStmt->fetchColumn();
            if ($activeId) {
                $stopResult = stopTimer($pdo, $user_id, $activeId);
                if (!$stopResult['success']) {
                    echo json_encode(['error' => 'Failed to stop existing timer']);
                    exit;
                }
            }
            $startTime = gmdate('Y-m-d H:i:s.v');
            $insertSql = "INSERT INTO ToTaLLog (userid, kpsid, start_time) VALUES (?, ?, ?)";
            $insertStmt = $pdo->prepare($insertSql);
            $insertStmt->execute([$user_id, $kpsId, $startTime]);
            $timerId = $pdo->lastInsertId();
$dt = new DateTime($startTime, new DateTimeZone('UTC'));
            echo json_encode(['success' => true, 'timerId' => $timerId, 'startTime' => $dt->format('Y-m-d\TH:i:s.v\Z')]);
            break;
        case 'stop':
            if ($method !== 'POST') {
                http_response_code(405);
                echo json_encode(['error' => 'Method not allowed']);
                exit;
            }
            $input = json_decode(file_get_contents('php://input'), true);
            $timerId = $input['timerId'] ?? null;
            if (!$timerId) {
                echo json_encode(['error' => 'Missing timerId']);
                exit;
            }
            $result = stopTimer($pdo, $user_id, $timerId);
            echo json_encode($result);
            break;
        case 'getTasks':
            $date = $_GET['date'] ?? getChinaBusinessDate();
            $sql = "SELECT dp.id AS taskId, dp.date, dp.kpsId, k.name AS kpsName, k.subject AS subjectKey, dp.content, dp.tag
                    FROM DailyPlans dp
                    LEFT JOIN KPs k ON dp.kpsId = k.uniqueId AND dp.userid = k.userid
                    WHERE dp.userid = ? AND dp.date = ? AND dp.deleted = 0 AND dp.status IS NULL";
            $stmt = $pdo->prepare($sql);
            $stmt->execute([$user_id, $date]);
            $tasks = $stmt->fetchAll(PDO::FETCH_ASSOC);
            $map = getSubjectDisplayMap($pdo, $user_id);
            foreach ($tasks as &$task) {
                $task['displayName'] = $map[$task['subjectKey']] ?? $task['subjectKey'];
            }
            echo json_encode($tasks);
            break;
        case 'getStats':
            $sql = "SELECT t.kpsid, k.subject, k.name, t.alltime
                    FROM ToTaL t
                    LEFT JOIN KPs k ON t.kpsid = k.uniqueId AND t.userid = k.userid
                    WHERE t.userid = ?";
            $stmt = $pdo->prepare($sql);
            $stmt->execute([$user_id]);
            $stats = $stmt->fetchAll(PDO::FETCH_ASSOC);

            $grouped = [];
            $totalSeconds = 0;
            foreach ($stats as $row) {
                $subj = $row['subject'] ?? 'unknown';
                if (!isset($grouped[$subj])) {
                    $grouped[$subj] = ['total' => 0, 'kps' => []];
                }
                $grouped[$subj]['total'] += $row['alltime'];
                $totalSeconds += $row['alltime'];
                $grouped[$subj]['kps'][] = [
                    'name' => $row['name'] ?? 'Unknown',
                    'time' => $row['alltime']
                ];
            }
            $displayMap = getSubjectDisplayMap($pdo, $user_id);

            $result = [];
            foreach ($grouped as $key => $data) {
                $result[] = [
                    'subjectKey'    => $key,
                    'displayName'   => $displayMap[$key] ?? $key,
                    'totalSeconds'  => $data['total'],
                    'kps'           => $data['kps']
                ];
            }
            echo json_encode(['totalSeconds' => $totalSeconds, 'subjects' => $result]);
            break;

        default:
            http_response_code(400);
            echo json_encode(['error' => 'Invalid action']);
    }
} catch (Exception $e) {
    http_response_code(500);
    echo json_encode(['error' => $e->getMessage()]);
}