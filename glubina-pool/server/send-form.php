<?php
header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: https://glubina-pool.ru');
header('Access-Control-Allow-Methods: POST');

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['success' => false, 'message' => 'Метод не разрешён']);
    exit;
}

// Дублирование заявок в Telegram. Токен и chat_id хранятся в tg-config.php
// рядом с этим файлом (в git не попадает). Без конфига заявки идут только на почту.
$TG_BOT_TOKEN = '';
$TG_CHAT_ID = '';
if (is_file(__DIR__ . '/tg-config.php')) {
    require __DIR__ . '/tg-config.php';
}

// Получаем данные из формы
$name = isset($_POST['name']) ? trim($_POST['name']) : '';
$phone = isset($_POST['phone']) ? trim($_POST['phone']) : '';
$message = isset($_POST['message']) ? trim($_POST['message']) : '';

// Журнал лидов: папка создаётся до антиспам-проверок, чтобы фиксировать
// и отброшенные заявки. Папка leads/ закрыта от скачивания своим .htaccess.
$leadsDir = __DIR__ . '/leads';
if (!is_dir($leadsDir)) {
    mkdir($leadsDir, 0755, true);
    file_put_contents($leadsDir . '/.htaccess',
        "<IfModule mod_authz_core.c>\nRequire all denied\n</IfModule>\n" .
        "<IfModule !mod_authz_core.c>\nOrder allow,deny\nDeny from all\n</IfModule>\n");
}
$ip = isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : '';

// Отброшенные антиспамом заявки пишем в spam.log: посетителю по-прежнему
// отвечаем «успех» (бот не должен понять защиту), но потерянная реальная
// заявка остаётся видимой для владельца сайта.
function logSpam($reason) {
    global $leadsDir, $ip, $name, $phone, $message;
    $clean = function ($v) { return str_replace(["\r", "\n", "\t"], ' ', (string)$v); };
    $line = date('c') . "\t" . $ip . "\t" . $reason . "\t" . $clean($name) . "\t" .
        $clean($phone) . "\t" . substr($clean($message), 0, 500) . "\n";
    @file_put_contents($leadsDir . '/spam.log', $line, FILE_APPEND | LOCK_EX);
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
    logSpam('ts elapsed=' . (int)$elapsedMs);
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

// Журнал лидов: сохраняем заявку ДО отправки, чтобы не потерять её при сбое почты.
$logLine = date('c') . "\t" . $ip . "\t" . $name . "\t" . $phoneDigits . "\t" .
    str_replace(["\r", "\n", "\t"], ' ', $message) . "\t" . ($source !== '' ? $source : '-') . "\n";
file_put_contents($leadsDir . '/leads.log', $logLine, FILE_APPEND | LOCK_EX);

// Формируем письмо
$to = 'info@glubina-pool.ru';
$subject = 'Заявка с сайта glubina-pool.ru';
$body = "Имя: $name\nТелефон: $phone\nСообщение: $message";
if ($source !== '') {
    $body .= "\nИсточник: $source";
}
$headers = "From: noreply@glubina-pool.ru\r\n";
$headers .= "Content-Type: text/plain; charset=UTF-8\r\n";

$mailOk = mail($to, $subject, $body, $headers);

// Дублируем в Telegram, если настроен
$tgOk = false;
$tgErr = '';
if ($TG_BOT_TOKEN !== '' && $TG_CHAT_ID !== '') {
    $tgText = "Новая заявка с сайта glubina-pool.ru\nИмя: $name\nТелефон: $phone\nСообщение: $message";
    if ($source !== '') {
        $tgText .= "\nИсточник: $source";
    }
    $tgUrl = 'https://api.telegram.org/bot' . $TG_BOT_TOKEN . '/sendMessage';
    $tgData = http_build_query(['chat_id' => $TG_CHAT_ID, 'text' => $tgText]);
    if (function_exists('curl_init')) {
        $ch = curl_init($tgUrl);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $tgData,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 5,
        ]);
        $tgResp = curl_exec($ch);
        $tgOk = $tgResp !== false && strpos($tgResp, '"ok":true') !== false;
        if (!$tgOk) {
            $tgErr = substr(preg_replace('/[\x00-\x1F\x7F]/', ' ', (string)$tgResp), 0, 200);
        }
        curl_close($ch);
    } else {
        $ctx = stream_context_create(['http' => [
            'method' => 'POST',
            'header' => "Content-Type: application/x-www-form-urlencoded\r\n",
            'content' => $tgData,
            'timeout' => 5,
            'ignore_errors' => true,
        ]]);
        $tgResp = @file_get_contents($tgUrl, false, $ctx);
        $tgOk = $tgResp !== false && strpos($tgResp, '"ok":true') !== false;
        if (!$tgOk) {
            $tgErr = substr(preg_replace('/[\x00-\x1F\x7F]/', ' ', (string)$tgResp), 0, 200);
        }
    }
}

// Статус доставки отдельной строкой в журнал: видно, какой канал сработал.
// Токен бота в журнал не попадает — только ответ Telegram без секретов.
$tgStatus = ($TG_BOT_TOKEN !== '' && $TG_CHAT_ID !== '') ? ($tgOk ? 'ok' : 'fail') : 'skip';
$statusLine = date('c') . "\tSTATUS\t" . $phoneDigits . "\tmail=" . ($mailOk ? 'ok' : 'fail') .
    "\ttg=" . $tgStatus . ($tgErr !== '' ? "\ttgErr=" . $tgErr : '') . "\n";
@file_put_contents($leadsDir . '/leads.log', $statusLine, FILE_APPEND | LOCK_EX);

if ($mailOk || $tgOk) {
    echo json_encode(['success' => true, 'message' => 'Заявка отправлена']);
} else {
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Ошибка отправки. Позвоните нам: +7 (918) 933-20-53']);
}
?>