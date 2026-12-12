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
    $configured = getenv('GLUBINA_SHARED');
    if (!$configured || $configured[0] !== '/') {
        return null;
    }
    $shared = @realpath($configured);
    $releaseTree = basename(dirname(__DIR__, 2)) === 'releases' ? dirname(__DIR__, 3) : __DIR__;
    $documentRoot = @realpath($_SERVER['DOCUMENT_ROOT'] ?? __DIR__) ?: __DIR__;
    foreach ([$releaseTree, $documentRoot] as $protected) {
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
foreach (['name', 'phone', 'message', 'website', 'ts', 'consent', 'referrer',
          'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as $field) {
    if (isset($_POST[$field]) && !is_string($_POST[$field])) {
        leadFailure(400, 'Некорректные данные заявки');
    }
}
$name = trim($_POST['name'] ?? '');
$phone = trim($_POST['phone'] ?? '');
$message = trim($_POST['message'] ?? '');
$shared = sharedDirectory();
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

// Источник лида: UTM-метки и referrer. Чистим управляющие символы, режем длину.
$sourceParts = [];
foreach (['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as $key) {
    $value = isset($_POST[$key]) ? trim($_POST[$key]) : '';
    $value = preg_replace('/[\x00-\x1F\x7F]/', '', $value);
    if ($value !== '') {
        $sourceParts[] = $key . '=' . substr($value, 0, 200);
    }
}
$referrer = isset($_POST['referrer']) ? trim($_POST['referrer']) : '';
$referrer = preg_replace('/[\x00-\x1F\x7F]/', '', $referrer);
if ($referrer !== '') {
    $sourceParts[] = 'referrer=' . substr($referrer, 0, 500);
}
$source = implode('; ', $sourceParts);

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
echo json_encode(['success' => true, 'message' => 'Заявка отправлена']);
