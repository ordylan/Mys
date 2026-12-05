<?php
//error_reporting(E_ALL);ini_set('display_errors',1);
date_default_timezone_set('UTC');
if (empty($_GET['proj'])) {
    http_response_code(400);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['error' => 'Missing required parameter: proj']);
    exit;
}
function loadEnv(string $path) {
    if (!file_exists($path)) {
        throw new RuntimeException(".env file not found at $path");
    }
    $lines = file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
    foreach ($lines as $line) {
        if (strpos(trim($line), '#') === 0) {
            continue;
        }
        if (strpos($line, '=') === false) {
            continue;
        }
        list($name, $value) = explode('=', $line, 2);
        $name = trim($name);
        $value = trim($value);
        $value = trim($value, "\"'");
        if (getenv($name) === false) {
            putenv("$name=$value");
            $_ENV[$name] = $value;
        }
    }
}
loadEnv(__DIR__ . '/.env');
$jwtSecret = getenv('JWT_SECRET');
if (empty($jwtSecret)) {
    throw new \RuntimeException('JWT_SECRET environment variable is not set.');
}
define('JWT_SECRET', $jwtSecret);

$TIME_FIELDS = ['createdAt','updatedAt','pinnedAt','timestamp','lastClicked','statusUpdatedAt','updatetime','lastLearnTime', 'lastReviewTime', 'lastDictationTime'];

$ALLOWED_TABLES = ['Announcements','AppConfig','DailyPlans','Flawless','KPs','MyLearningLogs','Favourite','Progress','OShuaLarKY_FAV'];

$TABLE_CONFIG = [
    'Announcements'  => ['id'=>'id', 'time'=>'updatedAt', 'fields'=>['text','createdAt','updatedAt','pinned','pinnedAt','deleted']],
    'AppConfig'      => ['id'=>'id', 'time'=>'updatedAt', 'fields'=>['subjects','updatedAt','deleted']],
    'DailyPlans'     => ['id'=>'id', 'time'=>'statusUpdatedAt', 'fields'=>['date','category','tag','content','kpsId','status','createdAt','statusUpdatedAt','deleted']],
    'Flawless'       => ['id'=>'id', 'time'=>'updatedAt', 'fields'=>['date','text','updatedAt']],
    'KPs'            => ['id'=>'uniqueId', 'time'=>'updatedAt', 'fields'=>['subject','name','clickCount','lastClicked','updatedAt','deleted']],
    'MyLearningLogs' => ['id'=>'id', 'time'=>'timestamp', 'fields'=>['KPsId','KPsName','timestamp']],
    'Favourite' => [
        'id'     => 'word',
        'time'   => 'updatetime',
        'fields' => ['word', 'isFavourite', 'errorCount', 'dictationCount',
                     'dictationErrorCount', 'answerCount',
                     'lastLearnTime', 'lastReviewTime', 'lastDictationTime',
                     'updatetime']
    ],
    'Progress' => [
        'id'     => 'key',
        'time'   => 'updatetime',
        'fields' => ['key', 'index', 'updatetime','words']
    ],
    'OShuaLarKY_FAV' => [
        'id' => 'key',
        'time' => 'updatedAt',
        'fields' => ['key', 'value', 'updatedAt']
    ]
];

$ID_COLS = [];
foreach ($TABLE_CONFIG as $table => $cfg) {
    $ID_COLS[$table] = $cfg['id'];
}
$PROJECT_TABLES = [
    'MyKPs' => ['Announcements','AppConfig','DailyPlans','Flawless','KPs','MyLearningLogs'],
    'MyWords' => ['Favourite', 'Progress'],
    'OShuaLarKY' => ['OShuaLarKY_FAV']
];
function getAllowedTablesForProject($project) {
    global $PROJECT_TABLES, $ALLOWED_TABLES;
    if (empty($project) || !isset($PROJECT_TABLES[$project])) {
        return []; 
    }
    return array_intersect($PROJECT_TABLES[$project], $ALLOWED_TABLES);
}
function getDB() {
    static $pdo = null;
    if ($pdo === null) {
        $host = getenv('DB_HOST') ?: '127.0.0.1';
        $db   = getenv('DB_NAME') ?: 'MyKPs';
        $user = getenv('DB_USER');
        $pass = getenv('DB_PASS');
        
        if ($user === false || $pass === false) {
            throw new \RuntimeException('Database credentials not set in environment.');
        }
        
        $pdo = new PDO(
            "mysql:host=$host;dbname=$db;charset=utf8mb4",
            $user,
            $pass,
            [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            ]
        );
    }
    return $pdo;
}
function base64url_encode($data) {
    return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}
function base64url_decode($data) {
    return base64_decode(strtr($data, '-_', '+/'));
}

function generate_token($user_id, $expire_seconds = 2666666) {
    $expire = time() + $expire_seconds;
    $data = "$user_id:$expire";
    $signature = hash_hmac('sha256', $data, JWT_SECRET);
    return base64_encode("$data:$signature");
}

function verify_token($token) {
    $decoded = base64_decode($token, true);
    if ($decoded === false) return null;
    $parts = explode(':', $decoded);
    if (count($parts) !== 3) return null;
    list($user_id, $expire, $signature) = $parts;
    if (time() > (int)$expire) return null;
    $data = "$user_id:$expire";
    $expected = hash_hmac('sha256', $data, JWT_SECRET);
    if (!hash_equals($expected, $signature)) return null;
    return (int)$user_id;
}

function authenticate() {
    $headers = getallheaders();
    $authHeader = $headers['Authorization'] ?? '';
    if (!preg_match('/KaoYanBiSheng\s+(.*)$/', $authHeader, $matches)) {
        http_response_code(401);
        echo json_encode(['error'=>'ReLoginAgain']);
        exit;
    }
    $token = $matches[1];
    $user_id = verify_token($token);
    if ($user_id === null) {
        http_response_code(401);
        echo json_encode(['error'=>'ReLoginAgain']);
        exit;
    }
    return $user_id;
}
function convertTime(&$data, $to='mysql') {
    if (!is_array($data)) return;
    foreach ($data as $k => &$v) {
        if (is_array($v)) { convertTime($v, $to); continue; }
        if (!in_array($k, $GLOBALS['TIME_FIELDS']) || !is_string($v)) continue;
        try {
            $dt = new DateTime($v);
            $dt->setTimezone(new DateTimeZone('UTC'));
            if ($to === 'mysql') {
                $v = $dt->format('Y-m-d H:i:s.v');
            } else {
                $v = $dt->format('Y-m-d\TH:i:s.v\Z');
            }
        } catch (Exception $e) {
        }
    }
}