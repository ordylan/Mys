<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Authorization, Content-Type');
header('Access-Control-Allow-Methods: GET, OPTIONS');
header('Cache-Control: no-store');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

function respond(array $payload, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function authenticateRequest(): void
{
    if (empty($_GET['proj'])) $_GET['proj'] = 'OShuaLarKY';
    $config = __DIR__ . '/../../MyKPs/api/config.php';
    if (!is_file($config)) respond(['error' => 'Authentication config is unavailable'], 500);
    require_once $config;

    $headers = function_exists('getallheaders') ? getallheaders() : [];
    $authorization = $headers['Authorization'] ?? $headers['authorization'] ?? $_SERVER['HTTP_AUTHORIZATION'] ?? '';
    if (!preg_match('/^KaoYanBiSheng\s+(.+)$/i', trim($authorization), $matches)
        || ($userId = verify_token($matches[1])) === null) {
        respond(['error' => 'ReLoginAgain'], 401);
    }
}

/** Ensure the .dict.dz gzip archive has a reusable, uncompressed cache. */
function dictionaryDataPath(string $archive): ?string
{
    $plain = preg_replace('/\.dz$/i', '', $archive);
    if (is_string($plain) && is_file($plain)) return $plain;
    if (!is_file($archive)) return null;

    $cacheDir = rtrim(sys_get_temp_dir(), DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'oshualarky-stardict';
    if (!is_dir($cacheDir) && !@mkdir($cacheDir, 0700, true) && !is_dir($cacheDir)) return null;
    $cache = $cacheDir . DIRECTORY_SEPARATOR . hash('sha256', realpath($archive) . ':' . (string) filemtime($archive)) . '.dict';
    if (is_file($cache)) return $cache;

    $lock = @fopen($cache . '.lock', 'c');
    if ($lock === false) return null;
    try {
        if (!flock($lock, LOCK_EX)) return null;
        if (is_file($cache)) return $cache;
        $input = @gzopen($archive, 'rb');
        if ($input === false) return null;
        $temporary = @tempnam($cacheDir, 'dict-');
        if ($temporary === false) {
            gzclose($input);
            return null;
        }
        $output = @fopen($temporary, 'wb');
        if ($output === false) {
            gzclose($input);
            @unlink($temporary);
            return null;
        }
        $ok = true;
        while (!gzeof($input)) {
            $chunk = gzread($input, 1024 * 1024);
            if ($chunk === false || ($chunk !== '' && fwrite($output, $chunk) !== strlen($chunk))) {
                $ok = false;
                break;
            }
        }
        gzclose($input);
        fclose($output);
        if (!$ok || !@rename($temporary, $cache)) {
            @unlink($temporary);
            return is_file($cache) ? $cache : null;
        }
        return $cache;
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}

/** Generate common English inflections; candidates are verified against the dictionaries. */
function wordVariants(string $word): array
{
    $variants = [];
    $add = static function (string $candidate) use (&$variants, $word): void {
        $candidate = strtolower($candidate);
        if ($candidate !== $word && preg_match('/^[a-z][a-z\'-]{0,63}$/', $candidate)) $variants[$candidate] = true;
    };

    $irregular = [
        'am' => ['be'], 'is' => ['be'], 'are' => ['be'], 'was' => ['be'], 'were' => ['be'], 'been' => ['be'], 'being' => ['be'],
        'went' => ['go'], 'gone' => ['go'], 'did' => ['do'], 'done' => ['do'], 'does' => ['do'],
        'had' => ['have'], 'has' => ['have'], 'saw' => ['see'], 'seen' => ['see'],
        'took' => ['take'], 'taken' => ['take'], 'made' => ['make'], 'came' => ['come'],
        'ran' => ['run'], 'bought' => ['buy'], 'brought' => ['bring'], 'thought' => ['think'],
        'children' => ['child'], 'men' => ['man'], 'women' => ['woman'], 'people' => ['person'],
        'mice' => ['mouse'], 'teeth' => ['tooth'], 'feet' => ['foot'], 'geese' => ['goose'],
        'better' => ['good', 'well'], 'best' => ['good', 'well'], 'worse' => ['bad'], 'worst' => ['bad'],
    ];
    foreach ($irregular[$word] ?? [] as $base) $add($base);

    if (preg_match('/ies$/', $word) && strlen($word) > 3) $add(substr($word, 0, -3) . 'y');
    if (preg_match('/ves$/', $word) && strlen($word) > 3) {
        $stem = substr($word, 0, -3);
        $add($stem . 'f');
        $add($stem . 'fe');
    }
    if (preg_match('/(ches|shes|xes|zes|sses)$/', $word)) $add(substr($word, 0, -2));
    if (preg_match('/es$/', $word) && strlen($word) > 3) $add(substr($word, 0, -2));
    if (preg_match('/s$/', $word) && !preg_match('/ss$/', $word)) $add(substr($word, 0, -1));
    if (preg_match('/ied$/', $word) && strlen($word) > 3) $add(substr($word, 0, -3) . 'y');
    if (preg_match('/ed$/', $word) && strlen($word) > 3) {
        $stem = substr($word, 0, -2);
        $add($stem);
        $add($stem . 'e');
        if (strlen($stem) > 2 && substr($stem, -1) === substr($stem, -2, 1)) $add(substr($stem, 0, -1));
    }
    if (preg_match('/ing$/', $word) && strlen($word) > 4) {
        $stem = substr($word, 0, -3);
        $add($stem);
        $add($stem . 'e');
        if (strlen($stem) > 2 && substr($stem, -1) === substr($stem, -2, 1)) $add(substr($stem, 0, -1));
    }
    if (preg_match('/(er|est)$/', $word) && strlen($word) > 4) {
        $suffixLength = str_ends_with($word, 'est') ? 3 : 2;
        $stem = substr($word, 0, -$suffixLength);
        $add($stem);
        $add($stem . 'e');
        if (strlen($stem) > 2 && substr($stem, -1) === substr($stem, -2, 1)) $add(substr($stem, 0, -1));
    }

    return array_keys($variants);
}

/** Build/load sparse offsets so searches only scan a small part of the sorted StarDict index. */
function dictionaryIndexCheckpoints(string $indexPath): ?array
{
    static $memoryCache = [];
    $stat = @stat($indexPath);
    if ($stat === false) return null;
    $cacheDir = rtrim(sys_get_temp_dir(), DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'oshualarky-stardict';
    if (!is_dir($cacheDir) && !@mkdir($cacheDir, 0700, true) && !is_dir($cacheDir)) return null;
    $identity = (realpath($indexPath) ?: $indexPath) . ':' . $stat['mtime'] . ':' . $stat['size'] . ':sidx-v2';
    $cache = $cacheDir . DIRECTORY_SEPARATOR . hash('sha256', $identity) . '.sidx';
    if (array_key_exists($cache, $memoryCache)) return $memoryCache[$cache];
    $load = static function () use ($cache): ?array {
        $contents = @file_get_contents($cache);
        if ($contents === false) return null;
        $checkpoints = @unserialize($contents, ['allowed_classes' => false]);
        return is_array($checkpoints) ? $checkpoints : null;
    };
    $checkpoints = $load();
    if ($checkpoints !== null) return $memoryCache[$cache] = $checkpoints;

    $lock = @fopen($cache . '.lock', 'c');
    if ($lock === false) return null;
    try {
        if (!flock($lock, LOCK_EX)) return null;
        $checkpoints = $load();
        if ($checkpoints !== null) return $memoryCache[$cache] = $checkpoints;
        $index = @file_get_contents($indexPath);
        if ($index === false) return null;
        $checkpoints = [];
        $length = strlen($index);
        $position = 0;
        $entryNumber = 0;
        while ($position < $length) {
            $entryOffset = $position;
            $wordEnd = strpos($index, "\0", $position);
            if ($wordEnd === false || $wordEnd + 9 > $length) break;
            if ($entryNumber % 256 === 0) {
                $checkpoints[] = [substr($index, $position, $wordEnd - $position), $entryOffset];
            }
            $position = $wordEnd + 9;
            $entryNumber++;
        }
        unset($index);
        $temporary = @tempnam($cacheDir, 'sidx-');
        if ($temporary !== false) {
            if (@file_put_contents($temporary, serialize($checkpoints), LOCK_EX) !== false && @rename($temporary, $cache)) {
            } else {
                @unlink($temporary);
            }
        }
        return $memoryCache[$cache] = $checkpoints;
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}

function checkpointOffset(array $checkpoints, string $target): int
{
    $low = 0;
    $high = count($checkpoints) - 1;
    $best = 0;
    while ($low <= $high) {
        $middle = intdiv($low + $high, 2);
        if (strcmp($checkpoints[$middle][0], $target) <= 0) {
            $best = $middle;
            $low = $middle + 1;
        } else {
            $high = $middle - 1;
        }
    }
    return $checkpoints[$best][1] ?? 0;
}

function readIndexEntry($file): ?array
{
    $word = stream_get_line($file, 65536, "\0");
    if ($word === false) return null;
    $metadata = fread($file, 8);
    if ($metadata === false || strlen($metadata) !== 8) return null;
    $values = unpack('Noffset/Nsize', $metadata);
    if ($values === false) return null;
    return ['word' => $word, 'key' => strtolower($word), 'offset' => $values['offset'], 'size' => $values['size']];
}

/** Exact and inflection lookup uses sparse seeks instead of scanning the complete index. */
function searchDictionary(array $dictionary, string $query, array $variants): array
{
    $checkpoints = dictionaryIndexCheckpoints($dictionary['idx']);
    if (!$checkpoints) return [];
    $file = @fopen($dictionary['idx'], 'rb');
    if ($file === false) return [];
    $variantRanks = array_fill_keys($variants, 1);
    $variantRanks[$query] = 0;
    $hits = [];
    try {
        foreach ($variantRanks as $target => $rank) {
            if (fseek($file, checkpointOffset($checkpoints, $target)) !== 0) continue;
            while (($entry = readIndexEntry($file)) !== null) {
                if (strcasecmp($entry['word'], $target) === 0) {
                    $hits[$target] = [
                        'word' => $entry['word'], 'offset' => $entry['offset'], 'size' => $entry['size'], 'rank' => $rank,
                    ];
                    break;
                }
                if (strcmp($entry['word'], $target) > 0) break;
            }
        }
    } finally {
        fclose($file);
    }
    return array_values($hits);
}

/** Fuzzy lookup is deferred until both dictionaries have no exact/inflection hit. */
function searchFuzzyDictionary(array $dictionary, string $query): array
{
    if (strlen($query) < 2) return [];
    $checkpoints = dictionaryIndexCheckpoints($dictionary['idx']);
    if (!$checkpoints) return [];
    $file = @fopen($dictionary['idx'], 'rb');
    if ($file === false) return [];
    $fuzzy = [];
    try {
        if (fseek($file, checkpointOffset($checkpoints, $query)) === 0) {
            while (($entry = readIndexEntry($file)) !== null) {
                $key = $entry['key'];
                if (str_starts_with($key, $query)) {
                    $fuzzy[$key] = $entry + ['rank' => 2];
                    if (count($fuzzy) >= 60) break;
                    continue;
                }
                if (strcmp($key, $query) > 0) break;
            }
        }

        if (count($fuzzy) < 60 && strlen($query) >= 3 && fseek($file, checkpointOffset($checkpoints, $query[0])) === 0) {
            while (($entry = readIndexEntry($file)) !== null) {
                $key = $entry['key'];
                if ($key === '') continue;
                if ($key[0] < $query[0]) continue;
                if ($key[0] > $query[0]) break;
                if (abs(strlen($key) - strlen($query)) <= 1 && levenshtein($key, $query) <= 1) {
                    $fuzzy[$key] = $entry + ['rank' => 3];
                    if (count($fuzzy) >= 60) break;
                }
            }
        }
    } finally {
        fclose($file);
    }
    uasort($fuzzy, static fn(array $left, array $right): int => strcasecmp($left['word'], $right['word']));
    return array_slice(array_values($fuzzy), 0, 60);
}

function cleanDefinition(string $definition): string
{
    $definition = preg_replace('/<\s*br\s*\/?>/i', "\n", $definition) ?? $definition;
    $definition = preg_replace('/<\/(?:p|div|li|dd|dt|tr)\s*>/i', "\n", $definition) ?? $definition;
    $definition = strip_tags($definition);
    $definition = html_entity_decode($definition, ENT_QUOTES | ENT_HTML5, 'UTF-8');
    return trim(preg_replace("/[\t ]+\n/", "\n", $definition) ?? $definition);
}

function readDefinition(string $path, int $offset, int $size): string
{
    if ($size <= 0 || $size > 2_000_000) return '';
    $file = @fopen($path, 'rb');
    if ($file === false) return '';
    try {
        if (fseek($file, $offset) !== 0) return '';
        $definition = '';
        while (strlen($definition) < $size && !feof($file)) {
            $chunk = fread($file, min(65536, $size - strlen($definition)));
            if ($chunk === false || $chunk === '') break;
            $definition .= $chunk;
        }
        return cleanDefinition($definition);
    } finally {
        fclose($file);
    }
}

if ($_SERVER['REQUEST_METHOD'] !== 'GET') respond(['error' => 'GET required'], 405);
authenticateRequest();
$query = strtolower(trim((string) ($_GET['q'] ?? '')));
if ($query === '' || !preg_match('/^[a-z][a-z\'-]{0,63}$/', $query)) {
    respond(['error' => 'q must be an English word (1-64 letters)'], 422);
}

$dictionaries = [
    [
        'name' => 'English-Chinese Dictionary',
        'idx' => __DIR__ . '/stardict-dict/en-zh.idx',
        'archive' => __DIR__ . '/stardict-dict/en-zh.dict.dz',
    ]
];
$variants = wordVariants($query);
$searches = [];
$hasDirectHit = false;
foreach ($dictionaries as $number => $dictionary) {
    $searches[$number] = searchDictionary($dictionary, $query, $variants);
    if ($searches[$number]) $hasDirectHit = true;
}
if (!$hasDirectHit) {
    foreach ($dictionaries as $number => $dictionary) {
        $searches[$number] = searchFuzzyDictionary($dictionary, $query);
    }
}

$matches = [];
foreach ($dictionaries as $number => $dictionary) {
    $candidates = $searches[$number];
    foreach ($candidates as $candidate) {
        $key = strtolower($candidate['word']);
        if (!isset($matches[$key])) {
            $matches[$key] = [
                'word' => $candidate['word'],
                'rank' => $candidate['rank'],
                'translations' => [],
                'locations' => [],
                'match' => $candidate['rank'] === 0 ? 'exact' : ($candidate['rank'] === 1 ? 'inflection' : 'fuzzy'),
            ];
        }
        if (!isset($matches[$key]['locations'][$number])) {
            $matches[$key]['locations'][$number] = [$candidate['offset'], $candidate['size']];
        }
        $matches[$key]['rank'] = min($matches[$key]['rank'], $candidate['rank']);
        $matches[$key]['match'] = $matches[$key]['rank'] === 0 ? 'exact' : ($matches[$key]['rank'] === 1 ? 'inflection' : 'fuzzy');
    }
}

uasort($matches, static function (array $left, array $right): int {
    return ($left['rank'] <=> $right['rank']) ?: strcasecmp($left['word'], $right['word']);
});
$results = [];
foreach (array_slice($matches, 0, 20, true) as $match) {
    $translations = [];
    foreach ($match['locations'] as $number => [$offset, $size]) {
        $dataPath = dictionaryDataPath($dictionaries[$number]['archive']);
        if ($dataPath === null) continue;
        $definition = readDefinition($dataPath, $offset, $size);
        if ($definition !== '') {
            $translations[] = ['dictionary' => $dictionaries[$number]['name'], 'translation' => $definition];
        }
    }
    $results[] = [
        'word' => $match['word'],
        'match' => $match['match'],
        'translations' => array_slice($translations, 0, 2),
    ];
}
respond(['query' => $query, 'results' => $results]);
