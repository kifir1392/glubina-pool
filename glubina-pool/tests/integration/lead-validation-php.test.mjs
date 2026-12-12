import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("PHP validates synthetic lead text before calling the delivery stub and confirms delivery once", async (t) => {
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
  copyFileSync(new URL("../../public/campaigns.json", import.meta.url), join(dir, "campaigns.json"));
  const shared = mkdtempSync(join(tmpdir(), "glubina-shared-"));
  t.after(() => rmSync(shared, { recursive: true, force: true }));
  mkdirSync(join(shared, "logs"), { mode: 0o700 });
  const runner = join(dir, "runner.php");
  writeFileSync(runner, `<?php
function mail(...$args) {
    fwrite(STDERR, "MAIL STUB\\n");
    if (getenv("DELAY")) usleep(100000);
    return !getenv("FAIL_MAIL");
}
register_shutdown_function(function () {
    fwrite(STDERR, 'HTTP ' . http_response_code() . "\\n");
});
$_SERVER['REQUEST_METHOD'] = 'POST';
$_POST = json_decode(stream_get_contents(STDIN), true, 512, JSON_THROW_ON_ERROR);
$_POST['ts'] ??= (string) (microtime(true) * 1000 - 3000);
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
  const request = (fields, env = {}) => new Promise((resolve, reject) => {
    const child = execFile(php, ["-n", "-d", "disable_functions=mail", "-d", "allow_url_fopen=0",
      "-d", "sendmail_path=/bin/sh /lab/mail-stub.sh", runner], {
      env: { ...process.env, GLUBINA_SHARED: shared, GLUBINA_LAB: "1", ...env },
    }, (error, stdout, stderr) => {
      if (error) return reject(error);
      try { resolve({ ...JSON.parse(stdout), stderr }); } catch (e) { reject(e); }
    });
    child.stdin.end(JSON.stringify({ name: "Synthetic", phone: "70000000000", consent: "1", ...fields }));
  });
  const request_id = crypto.randomUUID();
  const lead = { request_id, analytics_consent: "1", utm_source: "yandex", utm_term: "79001234567",
    referrer: "https://google.com/?name=Private", landing: "/calculator/" };
  for (const rejection of [{ website: "spam" }, { ts: "0" }]) {
    const result = await request({ ...lead, ...rejection });
    assert.equal(result.success, true);
    assert.equal(result.receipt, undefined);
    assert.doesNotMatch(JSON.stringify(result), /honeypot|timestamp|spam|MAIL STUB/);
  }
  const failure = await request(lead, { FAIL_MAIL: "1" });
  assert.equal(failure.success, false);
  assert.equal(failure.receipt, undefined);
  const responses = await Promise.all([request(lead, { DELAY: "1" }), request(lead, { DELAY: "1" })]);
  assert.equal(responses.filter(r => r.receipt === request_id).length, 1);
  assert.equal(responses.filter(r => r.stderr.includes("MAIL STUB")).length, 1);
  assert.equal((await request(lead)).receipt, undefined);
  const campaigns = join(dir, "campaigns.json");
  const dictionary = JSON.parse(readFileSync(campaigns, "utf8"));
  dictionary.utm_campaign.push("new_krd");
  writeFileSync(campaigns, JSON.stringify(dictionary));
  const runtime = await request({ ...lead, request_id: crypto.randomUUID(), utm_campaign: "new_krd",
    utm_content: "telegram", utm_medium: "cpc", utm_term: "бассейн под ключ" });
  assert.equal(runtime.success, true);
  const config = join(shared, "config");
  mkdirSync(config, { mode: 0o700 });
  writeFileSync(join(config, "telegram.json"), JSON.stringify({ token: "12345:" + "x".repeat(25), chat_id: "1" }), { mode: 0o600 });
  writeFileSync(join(config, "telegram-response.json"), '{"ok":true}');
  const next = crypto.randomUUID();
  const telegram = await request({ ...lead, request_id: next, analytics_consent: "" }, { FAIL_MAIL: "1" });
  assert.equal(telegram.receipt, next);
  const log = readFileSync(join(shared, "logs/leads.log"), "utf8");
  assert.match(log, /utm_source=yandex; landing=/);
  assert.match(log, /utm_medium=cpc; utm_campaign=new_krd; utm_term=бассейн под ключ/);
  assert.doesNotMatch(log, /Private|79001234567|utm_content=telegram/);
  assert.equal(log.trim().split("\n").map(line => JSON.parse(line)).at(-2).source, "");
});
