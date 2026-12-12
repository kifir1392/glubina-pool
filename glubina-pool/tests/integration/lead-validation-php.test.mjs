import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("PHP validates synthetic lead text before calling the delivery stub", (t) => {
  const php = process.env.GLUBINA_TEST_PHP || "php";
  const probe = spawnSync(php, ["-n", "-v"], { encoding: "utf8" });
  if (!process.env.GLUBINA_TEST_PHP && probe.error?.code === "ENOENT") {
    t.skip("PHP CLI unavailable. Set GLUBINA_TEST_PHP to run this check.");
    return;
  }
  assert.ifError(probe.error);
  assert.equal(probe.status, 0, probe.stderr);

  const dir = mkdtempSync(join(tmpdir(), "glubina-lead-php-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  copyFileSync(new URL("../../server/send-form.php", import.meta.url), join(dir, "send-form.php"));
  const shared = mkdtempSync(join(tmpdir(), "glubina-shared-"));
  t.after(() => rmSync(shared, { recursive: true, force: true }));
  mkdirSync(join(shared, "logs"), { mode: 0o700 });
  const runner = join(dir, "runner.php");
  writeFileSync(runner, `<?php
function mail(...$args) {
    fwrite(STDERR, "MAIL STUB\\n");
    return true;
}
register_shutdown_function(function () {
    fwrite(STDERR, 'HTTP ' . http_response_code() . "\\n");
});
$_SERVER['REQUEST_METHOD'] = 'POST';
$_POST = json_decode(stream_get_contents(STDIN), true, 512, JSON_THROW_ON_ERROR);
$_POST['ts'] = (string) (microtime(true) * 1000 - 3000);
require __DIR__ . '/send-form.php';
`);

  const name = "Я".repeat(148) + "🙂";
  const message = "界".repeat(1998) + "\r\n🙂";
  assert.equal(Buffer.byteLength(name), 300);
  assert.equal(Buffer.byteLength(message), 6000);
  const cases = [
    { label: "ASCII whitespace name", name: " \t\r\n", error: /Заполните имя/ },
    { label: "Unicode whitespace name", name: "\u00a0\u3000\ufeff", error: /Заполните имя/ },
    { label: "name and message at their limits", name: ` \t${name}\v `, message: ` \r\n${message}\r\n ` },
    { label: "301-byte name", name: name + "A", error: /Слишком длинное имя/ },
    { label: "6001-byte message", message: message + "A", error: /Слишком длинное имя или сообщение/ },
    { label: "non-ASCII spacing is counted", message: message + "\u00a0", error: /Слишком длинное имя или сообщение/ },
  ];
  for (const entry of cases) {
    const result = spawnSync(php, ["-n", "-d", "disable_functions=mail", "-d", "allow_url_fopen=0", runner], {
      env: { ...process.env, GLUBINA_SHARED: shared },
      input: JSON.stringify({
        name: entry.name ?? "Тестовая заявка", message: entry.message ?? "",
        phone: "+7 (000) 000-00-00", consent: "1",
      }),
      encoding: "utf8",
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${entry.label}: ${result.stderr}`);
    const response = JSON.parse(result.stdout);
    assert.equal(response.success, !entry.error, entry.label);
    if (entry.error) {
      assert.match(response.message, entry.error, entry.label);
      assert.equal(result.stderr.trim(), "HTTP 400", entry.label);
    } else {
      assert.match(result.stderr, /^MAIL STUB\r?\nHTTP\s*$/);
    }
  }
});
