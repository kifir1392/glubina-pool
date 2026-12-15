<?php
// Lab-only maintenance gate outside both roots. Never serve files directly.
if (getenv('GLUBINA_LAB') !== '1' || PHP_SAPI !== 'cli-server') {
    http_response_code(404);
    exit;
}
if ($_SERVER['REQUEST_METHOD'] === 'POST' && is_file('/fixture/blocked')) {
    http_response_code(503);
    exit;
}
if ($_SERVER['REQUEST_URI'] === '/send-form.php') {
    require '/fixture/current/send-form.php';
    exit;
}
header('Content-Type: text/html');
echo '<!doctype html><title>', readlink('/fixture/current'), '</title>';
