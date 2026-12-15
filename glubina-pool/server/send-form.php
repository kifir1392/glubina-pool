<?php
ini_set('display_errors', '0');
ini_set('zend.exception_ignore_args', '1');
header('Cache-Control: no-store');
header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: https://glubina-pool.ru');
header('Access-Control-Allow-Methods: POST');
set_exception_handler(static function (Throwable $error): void {
    error_log('glubina: unexpected form failure');
    leadFailure(500, 'Ошибка отправки. Позвоните нам: +7 (918) 933-20-53');
});


// Only the authenticated, temporary local include defines this constant.
if (defined('GLUBINA_PUBLICATION_PROBE') && $_SERVER['REQUEST_METHOD'] === 'GET') {
    $directory = sharedDirectory();
    if (!$directory || !is_writable($directory . '/logs') ||
        telegramConfig($directory . '/config')[0] !== 'configured') {
        return false;
    }
    return 'shared-receipts-v1';
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    if (getenv('GLUBINA_LAB') === '1') {
        header('X-Lab-PHP: ' . PHP_VERSION);
        header('X-Lab-Release: ' . trim((string) @file_get_contents(__DIR__ . '/release-id.txt')));
    }
    http_response_code(405);
    echo json_encode(['success' => false, 'message' => 'Метод не разрешён']);
    exit;
}

function leadFailure(int $status, string $message): never {
    http_response_code($status);
    echo json_encode(['success' => false, 'message' => $message]);
    exit;
}

function sharedDirectory(): ?string {
    $live = basename(__DIR__) === 'glubina-pool.ru' && basename(dirname(__DIR__)) === 'www';
    $expected = dirname(__DIR__, 2) . '/glubina-shared';
    $configured = getenv('GLUBINA_SHARED');
    if ($configured === false) {
        $configured = $_SERVER['GLUBINA_SHARED'] ?? null;
    }
    if ($configured === null && basename(__DIR__) === 'public' &&
        preg_match('/^[a-f0-9]{7,40}-[a-f0-9]{64}$/D', basename(dirname(__DIR__))) &&
        basename(dirname(__DIR__, 2)) === 'releases' && basename(dirname(__DIR__, 3)) === 'glubina-prod') {
        $configured = dirname(__DIR__, 4) . '/glubina-shared';
    }
    if ($live) {
        $configured ??= $expected;
        if ($configured !== $expected) {
            return null;
        }
    }
    if (!is_string($configured) || !$configured || $configured[0] !== '/') {
        return null;
    }
    $shared = @realpath($configured);
    $permissions = $shared ? @fileperms($shared) : false;
    $managed = $live || basename(dirname(__DIR__, 3)) === 'glubina-prod';
    if ($shared !== $configured || !is_dir($shared) || $permissions === false ||
        ($permissions & ($managed ? 0077 : 0022)) !== 0) {
        return null;
    }
    $releaseTree = basename(dirname(__DIR__, 2)) === 'releases' ? dirname(__DIR__, 3) : __DIR__;
    $documentRoot = @realpath(($_SERVER['DOCUMENT_ROOT'] ?? '') ?: __DIR__);
    if (!$documentRoot) {
        return null;
    }
    $roots = [$releaseTree, $documentRoot];
    if ($managed) {
        $roots[] = $live ? dirname(__DIR__) : dirname(__DIR__, 4) . '/www';
    }
    foreach ($roots as $protected) {
        if (!$shared || str_starts_with($shared . '/', $protected . '/') ||
            str_starts_with($protected . '/', rtrim($shared, '/') . '/')) {
            return null;
        }
    }
    return $shared;
}

function privateFile(string $directory, string $name, int $forbidden): bool {
    $file = $directory . '/' . $name;
    $info = @lstat($file);
    return $info !== false && ($info['mode'] & 0170000) === 0100000 &&
        ($info['mode'] & $forbidden) === 0;
}

function appendLead(string $directory, string $name, array $fields): bool {
    if (@realpath($directory) !== $directory || !is_dir($directory) ||
        ((int) @fileperms($directory) & 0077) !== 0) {
        return false;
    }
    clearstatcache(true, $directory . '/' . $name);
    $file = $directory . '/' . $name;
    if (@lstat($file) !== false && !privateFile($directory, $name, 0077)) {
        return false;
    }
    $line = json_encode(['time' => date('c')] + $fields, JSON_INVALID_UTF8_SUBSTITUTE | JSON_UNESCAPED_UNICODE);
    $mask = umask(0077);
    try {
        return @file_put_contents($file, $line . "\n", FILE_APPEND | LOCK_EX) === strlen($line) + 1;
    } finally {
        umask($mask);
    }
}

function telegramConfig(string $directory): array {
    $file = $directory . '/telegram.json';
    if (@lstat($file) === false) {
        return ['skip', null];
    }
    if (@realpath($directory) !== $directory || ((int) @fileperms($directory) & 0027) !== 0 ||
        !privateFile($directory, 'telegram.json', 0027)) {
        return ['config_error', null];
    }
    $raw = @file_get_contents($file, false, null, 0, 4097);
    $config = $raw !== false && strlen($raw) <= 4096 ? json_decode($raw, true) : null;
    if (!is_array($config) || !is_string($config['token'] ?? null) ||
        !preg_match('/\A[0-9]{5,20}:[A-Za-z0-9_-]{20,100}\z/D', $config['token']) ||
        !is_string($config['chat_id'] ?? null) || !preg_match('/\A-?[0-9]{1,20}\z/D', $config['chat_id'])) {
        return ['config_error', null];
    }
    return ['configured', $config];
}

function telegramDelivered(int $status, string $body): bool {
    $decoded = json_decode($body, true);
    return $status === 200 && is_array($decoded) && ($decoded['ok'] ?? null) === true;
}

function sendTelegram(#[\SensitiveParameter] array $config, #[\SensitiveParameter] string $text): bool {
    if (!function_exists('curl_init')) {
        return false;
    }
    $body = '';
    try {
        $curl = curl_init('https://api.telegram.org/bot' . $config['token'] . '/sendMessage');
        $options = [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => http_build_query(['chat_id' => $config['chat_id'], 'text' => $text]),
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_CONNECTTIMEOUT => 3,
            CURLOPT_TIMEOUT => 5,
            CURLOPT_WRITEFUNCTION => static function ($handle, string $data) use (&$body): int {
                if (strlen($body) + strlen($data) > 65536) {
                    return 0;
                }
                $body .= $data;
                return strlen($data);
            },
        ];
        return @curl_setopt_array($curl, $options) && @curl_exec($curl) === true &&
            telegramDelivered(curl_getinfo($curl, CURLINFO_RESPONSE_CODE), $body);
    } catch (Throwable) {
        return false;
    }
}

$lab = getenv('GLUBINA_LAB') === '1';
$failureMessage = 'Ошибка отправки. Позвоните нам: +7 (918) 933-20-53';
foreach (['name', 'phone', 'message', 'website', 'ts', 'consent', 'referrer', 'traffic', 'landing', 'analytics_consent', 'request_id',
          'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as $field) {
    if (isset($_POST[$field]) && !is_string($_POST[$field])) {
        leadFailure(400, 'Некорректные данные заявки');
    }
}
$name = trim($_POST['name'] ?? '');
$phone = trim($_POST['phone'] ?? '');
$message = trim($_POST['message'] ?? '');
$shared = sharedDirectory();
if (basename(__DIR__) === 'glubina-pool.ru' && basename(dirname(__DIR__)) === 'www') {
    $release = trim((string) @file_get_contents(__DIR__ . '/release-id.txt'));
    if (!$shared || !preg_match('/^[a-f0-9]{7,40}-[a-f0-9]{64}$/D', $release) ||
        !privateFile($shared, 'accept.json', 0077) ||
        json_decode((string) @file_get_contents($shared . '/accept.json'), true) !== $release) {
        leadFailure(503, $failureMessage);
    }
}
$leadsDir = $shared ? $shared . '/logs' : '';
$ip = $_SERVER['REMOTE_ADDR'] ?? '';
$lead = ['ip' => $ip, 'name' => $name, 'phone' => $phone, 'message' => $message];

function logSpam(string $reason): void {
    global $leadsDir, $ip;
    // Keep an anti-spam signal without recording rejected input.
    if (!$leadsDir || !appendLead($leadsDir, 'spam.log', ['ip' => $ip, 'reason' => $reason])) {
        error_log('glubina: spam journal unavailable');
    }
}

// Антиспам: поле-ловушка website человек не заполняет, бот — заполняет.
// Боту отвечаем «успех», чтобы не пытался обойти защиту.
if (!empty($_POST['website'])) {
    logSpam('honeypot');
    echo json_encode(['success' => true, 'message' => 'Заявка отправлена']);
    exit;
}

// Антиспам: метку времени ts ставит JS в браузере. Без неё или старше суток — бот.
// Отправка быстрее 2 секунд после загрузки — бот. Отрицательные значения до минуты
// допускаем: у клиента могут быть неточные часы, терять реальные заявки нельзя.
$ts = isset($_POST['ts']) ? (float)$_POST['ts'] : 0;
$elapsedMs = microtime(true) * 1000 - $ts;
if ($ts <= 0 || $elapsedMs > 86400000 || $elapsedMs < -60000 || ($elapsedMs >= 0 && $elapsedMs < 2000)) {
    logSpam('timestamp');
    echo json_encode(['success' => true, 'message' => 'Заявка отправлена']);
    exit;
}

// Проверяем обязательные поля
// Match the browser's blank-name check after the byte-oriented PHP trim().
if ($name === '' || preg_match('/\A[\p{Z}\x{0009}-\x{000D}\x{FEFF}]*\z/u', $name) === 1 || $phone === '') {
    http_response_code(400);
    echo json_encode(['success' => false, 'message' => 'Заполните имя и телефон']);
    exit;
}

// Телефон: 11 цифр, начинается с 7 (клиент шлёт маску +7 (XXX) XXX-XX-XX)
$phoneDigits = preg_replace('/\D+/', '', $phone);
if (strlen($phoneDigits) !== 11 || $phoneDigits[0] !== '7') {
    http_response_code(400);
    echo json_encode(['success' => false, 'message' => 'Введите номер телефона полностью: +7 и 10 цифр']);
    exit;
}

// Ограничения длины (байты): имя ~100 символов, сообщение ~2000
if (strlen($name) > 300 || strlen($message) > 6000) {
    http_response_code(400);
    echo json_encode(['success' => false, 'message' => 'Слишком длинное имя или сообщение']);
    exit;
}

// Согласие на обработку ПД (152-ФЗ): в форме отдельный чекбокс, без него заявку не принимаем
$consent = isset($_POST['consent']) ? $_POST['consent'] : '';
if ($consent !== '1') {
    http_response_code(400);
    echo json_encode(['success' => false, 'message' => 'Отметьте согласие на обработку персональных данных']);
    exit;
}

// Never trust the attribution supplied by a direct POST.
$sourceParts = [];
if (($_POST['analytics_consent'] ?? '') === '1') {
    if (in_array($_POST['traffic'] ?? '', ['direct', 'referral', 'tagged'], true)) {
        $sourceParts[] = 'traffic=' . $_POST['traffic'];
    }
    $rawCodes = @file_get_contents(__DIR__ . '/campaigns.json', false, null, 0, 65537);
    $campaigns = $rawCodes !== false && strlen($rawCodes) <= 65536 ? json_decode($rawCodes, true) : [];
    foreach (['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as $key) {
        $value = $_POST[$key] ?? '';
        $codes = $campaigns[$key] ?? [];
        $pattern = $key === 'utm_term' ? '/\A(?=.{1,80}\z)[а-яёa-z]+(?: [а-яёa-z]+)*\z/u' : '/\A[a-z][a-z0-9_]{0,47}\z/';
        if (strlen($value) <= 160 && preg_match($pattern, $value) && is_array($codes) && in_array($value, $codes, true)) {
            $sourceParts[] = $key . '=' . $value;
        }
    }
    if (preg_match('~\Ahttps?://(?:yandex\.ru|ya\.ru|google\.com|google\.ru|vk\.com|t\.me|max\.ru|dzen\.ru|mail\.ru|bing\.com|avito\.ru)/\z~', $_POST['referrer'] ?? '')) {
        $sourceParts[] = 'referrer=' . $_POST['referrer'];
    }
    $landing = $_POST['landing'] ?? '';
    if (preg_match('~\A/(?:(?:calculator|blog|privacy|services/(?:stroitelstvo|proektirovanie|servis|inzhenernye-sistemy))/)?\z~', $landing) ||
        (preg_match('~\A/blog/[a-z0-9-]{1,120}/\z~', $landing) && is_file(__DIR__ . $landing . 'index.html'))) {
        $sourceParts[] = 'landing=' . $_POST['landing'];
    }
}
$source = implode('; ', $sourceParts);

// Serialize retries across PHP workers. Keep only hashes, never lead contents.
// One private bucket per hash prefix, released automatically on request exit.
$requestId = $_POST['request_id'] ?? '';
$success = ['success' => true, 'message' => 'Заявка отправлена'];
if ($requestId !== '') {
    if (!preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/', $requestId)) {
        leadFailure(400, $failureMessage);
    }
    $key = hash('sha256', $requestId);
    $bucket = 'receipts-' . substr($key, 0, 2) . '.json';
    $file = $leadsDir . '/' . $bucket;
    if (!$leadsDir || @realpath($leadsDir) !== $leadsDir || (@fileperms($leadsDir) & 0077) !== 0 ||
        (@lstat($file) !== false && !privateFile($leadsDir, $bucket, 0077))) {
        leadFailure(503, $failureMessage);
    }
    $mask = umask(0077);
    $lock = @fopen($file, 'c+');
    umask($mask);
    if (!$lock || !flock($lock, LOCK_EX)) {
        leadFailure(503, $failureMessage);
    }
    $raw = stream_get_contents($lock);
    $receipts = $raw === '' ? [] : json_decode($raw, true);
    if (!is_array($receipts)) {
        leadFailure(503, $failureMessage);
    }
    $receipts = array_filter($receipts, static fn($expiry) => $expiry > time());
    if (isset($receipts[$key])) {
        echo json_encode($success);
        exit;
    }
}

// Keep a lead before attempting delivery, including when both channels fail.
$lead['phone'] = $phoneDigits;
$lead['source'] = $source;
$lead['id'] = bin2hex(random_bytes(12));
if (!$leadsDir || !appendLead($leadsDir, 'leads.log', ['event' => 'lead'] + $lead)) {
    error_log('glubina: lead journal unavailable');
    leadFailure(503, $failureMessage);
}

$configDir = $shared . '/config';
[$tgStatus, $config] = telegramConfig($configDir);
$body = "Имя: $name\nТелефон: $phone\nСообщение: $message";
if ($source !== '') {
    $body .= "\nИсточник: $source";
}
$headers = "From: noreply@glubina-pool.ru\r\nContent-Type: text/plain; charset=UTF-8\r\n";
try {
    $mailOk = (!$lab || ini_get('sendmail_path') === '/bin/sh /lab/mail-stub.sh') &&
        @mail('info@glubina-pool.ru', 'Заявка с сайта glubina-pool.ru', $body, $headers);
} catch (Throwable) {
    $mailOk = false;
}

$tgOk = false;
if ($config !== null) {
    if ($lab) {
        // Fixtures are mounted in the isolated lab only. They never change the external endpoint.
        $fixture = @file_get_contents($configDir . '/telegram-response.json', false, null, 0, 65537);
        $tgOk = $fixture !== false && strlen($fixture) <= 65536 && telegramDelivered(200, $fixture);
    } else {
        $tgOk = sendTelegram($config, "Новая заявка с сайта glubina-pool.ru\n" . $body);
    }
    $tgStatus = $tgOk ? ($lab ? 'stub' : 'ok') : 'fail';
}

if (!appendLead($leadsDir, 'leads.log', [
    'event' => 'delivery', 'id' => $lead['id'], 'mail' => $mailOk ? 'ok' : 'fail', 'telegram' => $tgStatus,
])) {
    error_log('glubina: delivery journal unavailable');
}
if (!$mailOk && !$tgOk) {
    leadFailure(500, $failureMessage);
}
if ($requestId !== '') {
    $receipts[$key] = time() + 86400;
    $encoded = json_encode($receipts);
    if (rewind($lock) && fwrite($lock, $encoded) === strlen($encoded) &&
        ftruncate($lock, strlen($encoded)) && fflush($lock)) {
        $success['receipt'] = $requestId;
    } else {
        error_log('glubina: receipt journal unavailable');
    }
}
echo json_encode($success);
