<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Authorization, Content-Type');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
header('Cache-Control: no-store');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

if (empty($_GET['proj'])) $_GET['proj'] = 'OShuaLarKY';
$myKpsConfig = __DIR__ . '/../../MyKPs/api/config.php';
if (!is_file($myKpsConfig)) {
    http_response_code(500);
    echo json_encode(['error' => 'MyKPs authentication config is unavailable']);
    exit;
}
require_once $myKpsConfig;

function respond(array $payload, int $status = 200): never {
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function requestInput(): array {
    $input = json_decode(file_get_contents('php://input'), true);
    return is_array($input) ? $input : [];
}

function authenticateRequest(): int {
    $headers = function_exists('getallheaders') ? getallheaders() : [];
    $authorization = $headers['Authorization'] ?? $headers['authorization'] ?? $_SERVER['HTTP_AUTHORIZATION'] ?? '';
    if (!preg_match('/^KaoYanBiSheng\s+(.+)$/i', trim($authorization), $matches)) {
        respond(['error' => 'ReLoginAgain'], 401);
    }
    $userId = verify_token($matches[1]);
    if ($userId === null) respond(['error' => 'ReLoginAgain'], 401);
    return $userId;
}

function login(): never {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') respond(['error' => 'POST required'], 405);
    $input = requestInput();
    $username = trim((string) ($input['username'] ?? ''));
    $password = (string) ($input['password'] ?? '');
    if ($username === '' || $password === '') respond(['error' => 'Missing username or password'], 400);

    try {
        $pdo = getDB();
        $stmt = $pdo->prepare('SELECT id, pass FROM users WHERE username = ?');
        $stmt->execute([$username]);
        $user = $stmt->fetch();
    } catch (Throwable) {
        respond(['error' => 'Authentication database is unavailable'], 503);
    }
    if (!$user || !password_verify($password, (string) $user['pass'])) {
        respond(['error' => 'Invalid credentials'], 401);
    }
    respond(['token' => generate_token($user['id'])]);
}

function db(): ?PDO {
    $configFile = __DIR__ . '/config.php';
    if (!is_file($configFile)) return null;
    try {
        $config = require $configFile;
        return new PDO($config['dsn'], $config['username'], $config['password'], [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
    } catch (Throwable) {
        return null;
    }
}

function decodeQuestion(array $row): array {
    if (isset($row['options_json']) && is_string($row['options_json'])) {
        $row['options_json'] = json_decode($row['options_json'], true) ?: [];
    }
    foreach (['content_html', 'explanation_html'] as $field) {
        if (isset($row[$field]) && is_string($row[$field])) {
            $row[$field] = preg_replace_callback(
                '/<a\b[^>]*>.*?<\/a\s*>/is',
                static function (array $match): string {
                    if (preg_match('/\bhref\s*=\s*(["\'])(.*?)\1/is', $match[0], $href)
                        && preg_match('~(?:^|/)downloadVoice\.action(?:[?#]|$)~i', html_entity_decode($href[2], ENT_QUOTES | ENT_HTML5, 'UTF-8'))) {
                        return '';
                    }
                    return $match[0];
                },
                $row[$field]
            );
            $row[$field] = preg_replace(
                '/(<img\b[^>]*?)\s+width\s*=\s*(?:"[^"]*"|\'[^\']*\'|[^\s>]+)/i',
                '$1',
                $row[$field]
            );
            $row[$field] = preg_replace_callback(
                '/(\bsrc\s*=\s*["\'])(?!https?:\/\/|\/\/|data:|blob:)([^"\']+)(["\'])/i',
                static fn (array $match): string => $match[1] . 'https://temp.ordylan.com/T_Files/' . ltrim($match[2], '/') . $match[3],
                $row[$field]
            );
        }
    }
    return $row;
}

function loadQuestions(PDO $pdo, int $examId, ?int $limit = null): array {
    $limitSql = $limit === null ? '' : ' LIMIT ' . max(1, min(100, $limit));
    $orderSql = $limit === null ? 'sort_order, id' : 'RAND()';
    $stmt = $pdo->prepare('SELECT id, exam_id, parent_id, question_no, question_type, points, content_html, options_json, answer_key, explanation_html, sort_order FROM MyKYT_Q WHERE exam_id = ? AND parent_id IS NULL ORDER BY ' . $orderSql . $limitSql);
    $stmt->execute([$examId]);
    return attachSubquestions($pdo, array_map('decodeQuestion', $stmt->fetchAll()));
}

function parseQuestionIds(): array {
    if (!isset($_GET['id'])) respond(['error' => 'id is required'], 422);
    $rawIds = explode(',', (string) $_GET['id']);
    if (!$rawIds || count($rawIds) > 100) respond(['error' => 'up to 100'], 422);

    $ids = [];
    foreach ($rawIds as $rawId) {
        $rawId = trim($rawId);
        $maxId = (string) PHP_INT_MAX;
        if (!preg_match('/^[1-9][0-9]*$/', $rawId)
            || strlen($rawId) > strlen($maxId)
            || (strlen($rawId) === strlen($maxId) && strcmp($rawId, $maxId) > 0)) {
            respond(['error' => 'question ids must be positive integers'], 422);
        }
        $id = (int) $rawId;
        if (!in_array($id, $ids, true)) $ids[] = $id;
    }
    return $ids;
}

function loadQuestionsByIds(PDO $pdo, array $ids): array {
    $placeholders = implode(',', array_fill(0, count($ids), '?'));
    $stmt = $pdo->prepare('SELECT id, parent_id FROM MyKYT_Q WHERE id IN (' . $placeholders . ')');
    $stmt->execute($ids);
    $requestedRows = $stmt->fetchAll();
    $foundIds = array_map(static fn (array $row): int => (int) $row['id'], $requestedRows);
    $rootIds = [];
    foreach ($requestedRows as $row) {
        $rootId = $row['parent_id'] === null ? (int) $row['id'] : (int) $row['parent_id'];
        if (!in_array($rootId, $rootIds, true)) $rootIds[] = $rootId;
    }
    if (!$rootIds) return ['questions' => [], 'found_ids' => []];

    $rootPlaceholders = implode(',', array_fill(0, count($rootIds), '?'));
    $stmt = $pdo->prepare('SELECT id, exam_id, parent_id, question_no, question_type, points, content_html, content_text, options_json, answer_key, explanation_html, sort_order FROM MyKYT_Q WHERE id IN (' . $rootPlaceholders . ')');
    $stmt->execute($rootIds);
    $rows = array_map('decodeQuestion', $stmt->fetchAll());
    $byId = [];
    foreach (attachSubquestions($pdo, $rows) as $question) $byId[(int) $question['id']] = $question;
    $questions = [];
    foreach ($rootIds as $id) if (isset($byId[$id])) $questions[] = $byId[$id];
    return ['questions' => $questions, 'found_ids' => $foundIds];
}

function attachSubquestions(PDO $pdo, array $questions): array {
    if (!$questions) return [];

    $groupIds = array_values(array_filter(array_map(
        static fn (array $question): ?int => $question['question_type'] === 'group' ? (int) $question['id'] : null,
        $questions
    )));
    if (!$groupIds) return $questions;

    $placeholders = implode(',', array_fill(0, count($groupIds), '?'));
    $stmt = $pdo->prepare('SELECT id, exam_id, parent_id, question_no, question_type, points, content_html, content_text, options_json, answer_key, explanation_html, sort_order FROM MyKYT_Q WHERE parent_id IN (' . $placeholders . ') ORDER BY parent_id, sort_order, id');
    $stmt->execute($groupIds);
    $children = [];
    foreach (array_map('decodeQuestion', $stmt->fetchAll()) as $child) {
        $children[(int) $child['parent_id']][] = $child;
    }
    foreach ($questions as &$question) {
        if ($question['question_type'] === 'group') {
            $question['subquestions'] = $children[(int) $question['id']] ?? [];
        }
    }
    unset($question);
    return $questions;
}

function loadRandomQuestions(PDO $pdo, string $subject, int $limit): array {
    $limit = max(1, min(100, $limit));
    $stmt = $pdo->prepare(
        'SELECT q.id, q.exam_id, q.parent_id, q.question_no, q.question_type, q.points, q.content_html, q.options_json, q.answer_key, q.explanation_html, q.sort_order FROM MyKYT_Q q '
        . 'INNER JOIN MyKYT_P p ON p.id = q.exam_id '
        . 'WHERE p.subject = ? AND q.parent_id IS NULL '
        . 'ORDER BY RAND() LIMIT ' . $limit
    );
    $stmt->execute([$subject]);
    return attachSubquestions($pdo, array_map('decodeQuestion', $stmt->fetchAll()));
}

$action = $_GET['action'] ?? 'subjects';
if ($action === 'login') login();
authenticateRequest();
$pdo = db();

try {
    if ($action === 'subjects') {
        $subjects = [
            ['key' => '408', 'name' => '408'],
            ['key' => 'math1', 'name' => 'Math I'],
            ['key' => '13', 'name' => 'English I'],
            ['key' => 'liuji', 'name' => 'CET 6'],
        ];
        respond(['subjects' => $subjects]);
    }

    if ($action === 'exams') {
        $subject = trim((string) ($_GET['subject'] ?? ''));
        if (!$subject) respond(['error' => 'subject is required'], 422);
        if (!$pdo) respond(['error' => 'Database is not configured or unavailable'], 503);
        $stmt = $pdo->prepare('SELECT id, title, total_score, time_minutes, subject FROM MyKYT_P WHERE subject = ? ORDER BY created_at DESC, id DESC');
        $stmt->execute([$subject]);
        respond(['exams' => $stmt->fetchAll()]);
    }

    if ($action === 'paper') {
        $examId = (int) ($_GET['exam_id'] ?? 0);
        if (!$pdo) respond(['error' => 'Database is not configured or unavailable'], 503);
        $stmt = $pdo->prepare('SELECT id, title, total_score, time_minutes, subject FROM MyKYT_P WHERE id = ?');
        $stmt->execute([$examId]);
        $exam = $stmt->fetch();
        if (!$exam) respond(['error' => 'paper not found'], 404);
        respond(['exam' => $exam, 'questions' => loadQuestions($pdo, $examId)]);
    }

    if ($action === 'question') {
        $ids = parseQuestionIds();
        if (!$pdo) respond(['error' => 'Database is not configured or unavailable'], 503);
        $result = loadQuestionsByIds($pdo, $ids);
        $questions = $result['questions'];
        if (!$questions) respond(['error' => 'question not found'], 404);
        $missingIds = array_values(array_diff($ids, $result['found_ids']));
        $payload = [
            'questions' => $questions,
            'missing_ids' => $missingIds,
        ];
        if (count($ids) === 1 && count($result['found_ids']) === 1 && count($questions) === 1) $payload['question'] = $questions[0];
        respond($payload);
    }

    if ($action === 'random') {
        $subject = trim((string) ($_GET['subject'] ?? ''));
        $count = max(1, min(100, (int) ($_GET['count'] ?? 10)));
        if (!$subject) respond(['error' => 'subject is required'], 422);
        if (!$pdo) respond(['error' => 'Database is not configured or unavailable'], 503);
        $stmt = $pdo->prepare('SELECT COUNT(*) FROM MyKYT_Q q INNER JOIN MyKYT_P p ON p.id = q.exam_id WHERE p.subject = ? AND q.parent_id IS NULL');
        $stmt->execute([$subject]);
        if ((int) $stmt->fetchColumn() === 0) respond(['error' => 'no questions for subject'], 404);
        respond([
            'exam' => ['title' => 'Random practice', 'subject' => $subject],
            'questions' => loadRandomQuestions($pdo, $subject, $count),
            'generated' => true,
        ]);
    }

    respond(['error' => 'unknown action'], 404);
} catch (Throwable $error) {
    respond(['error' => 'server error', 'detail' => $error->getMessage()], 500);
}
