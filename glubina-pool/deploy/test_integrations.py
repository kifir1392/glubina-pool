"""Targeted PHP checks against a disposable Compose project."""
import io
import http.client
import json
import os
from pathlib import Path
import ssl
import tarfile
import tempfile
import time
from urllib.parse import urlencode

from release import Publisher, ReleaseError, build, digest, inventory

ORIGIN = "apache"
CANARY = "240002:" + "Lab_secret_fixture_" * 2


def request(path, fields=None):
    connection = http.client.HTTPSConnection(ORIGIN, 8443, timeout=5,
                                              context=ssl.create_default_context(cafile="/trust/lab.crt"))
    try:
        connection.request("POST" if fields else "GET", path,
                           urlencode(fields) if fields else None,
                           {"Content-Type": "application/x-www-form-urlencoded"})
        response = connection.getresponse()
        body = response.read()
        assert CANARY.encode() not in body
        return response.status, body
    finally:
        connection.close()


def post(name, status, **updates):
    fields = {"name": name, "phone": "+7 (000) 000-00-00", "consent": "1",
              "ts": str(int(time.time() * 1000) - 3000)} | updates
    actual, body = request("/send-form.php", fields)
    assert actual == status, (name, actual)
    assert json.loads(body)["success"] == (status == 200)


def fixture(config, response=None, mail_fail=False, unsafe_mode=False):
    root = Path("/fixtures/config")
    for name in ("telegram.json", "telegram-response.json", "mail-fail"):
        (root / name).unlink(missing_ok=True)
    if config is not None:
        secret = root / "telegram.json"
        secret.write_text(config)
        secret.chmod(0o644 if unsafe_mode else 0o640)
        os.chown(secret, 0, 33)
    if response is not None:
        (root / "telegram-response.json").write_text(response)
    if mail_fail:
        (root / "mail-fail").touch()


def verify_archive_policy(publisher, release):
    with tempfile.TemporaryDirectory() as work:
        root = Path(work)
        public = root / "export"
        public.mkdir()
        handler = root / "send-form.php"
        handler.write_text("<?php")
        for index, (name, content) in enumerate((
            ("telegram.json", "{}"), (".env", "PRIVATE=value"), ("shared/logs/leads.log", "log"),
            ("public-note.txt", CANARY),
        )):
            file = public / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(content)
            archive = root / "bad.tar.gz"
            try:
                build(public, handler, "abcdef0", archive)
            except ValueError as error:
                assert "private" in str(error)
            else:
                raise AssertionError("private data accepted by packer")
            file.unlink()
            for parent in file.parents:
                if parent == public:
                    break
                parent.rmdir()

            with tarfile.open(archive, "w:gz") as payload:
                encoded = content.encode()
                entry = tarfile.TarInfo("public/" + name)
                entry.size = len(encoded)
                payload.addfile(entry, io.BytesIO(encoded))
            attempt = f"private-{index}"
            with archive.open("rb") as stream:
                publisher.receive(attempt, stream)
            try:
                publisher.verify_archive(attempt, release, digest(archive))
            except ValueError as error:
                assert "private" in str(error) or "unsupported" in str(error)
            else:
                raise AssertionError("private data accepted by verifier")
            archive.unlink()


def verify_recovery(publisher, original, valid):
    public = publisher.public(original)
    for name in ("robots.txt", "sitemap.xml", "campaigns.json", "privacy/index.html"):
        assert request("/" + name.removesuffix("index.html")) == (200, (public / name).read_bytes()), name
    assert request("/calculator/index.html")[0] == 301
    assert request("/404.html")[0] == 404
    fixture(valid, '{"ok":true}', mail_fail=True)
    key = "12345678-1234-4234-8234-123456789abc"
    # Discard the response body after acceptance, as on a client disconnect.
    conn = http.client.HTTPSConnection(ORIGIN, 8443, timeout=5,
                                       context=ssl.create_default_context(cafile="/trust/lab.crt"))
    conn.request("POST", "/send-form.php", urlencode({
        "name": "Recovery", "phone": "+7 (000) 000-00-00", "consent": "1",
        "ts": str(int(time.time() * 1000) - 3000), "request_id": key,
    }), {"Content-Type": "application/x-www-form-urlencoded"})
    assert conn.getresponse().status == 200
    conn.close()
    before = inventory(Path("/fixtures"))
    post("Recovery", 200, request_id=key)
    assert inventory(Path("/fixtures")) == before
    assert any(name.startswith("logs/receipts-") for name in before)

    with tempfile.TemporaryDirectory() as work, publisher.locked():
        root = Path(work)
        export = root / "export"
        (export / "calculator").mkdir(parents=True)
        (export / "_next/static").mkdir(parents=True)
        asset = "_next/static/recovery.js"
        (export / asset).write_text("/* recovery */")
        (export / "index.html").write_text(f'<script src="/{asset}"></script>')
        (export / "calculator/index.html").write_text("calculator")
        (export / "404.html").write_text("missing")
        handler = root / "send-form.php"
        source = (public / handler.name).read_bytes()
        for label in ("broken", "healthy"):
            # Candidate uses HTTP. Fail only on the active HTTPS virtual host.
            fault = b"<?php if ($_SERVER['SERVER_PORT'] == 8443) { http_response_code(500); exit; } ?>"
            handler.write_bytes(fault + source if label == "broken" else source)
            archive = root / (label + ".tar.gz")
            job = build(export, handler, "abcdef0", archive)
            target = job["release"]
            with archive.open("rb") as stream:
                publisher.receive(label, stream)
            publisher.verify_archive(label, target, job["sha256"])
            if label == "broken":
                try:
                    publisher.activate(target)
                except ReleaseError as error:
                    assert "HTTP probe returned 500" in str(error)
                else:
                    raise AssertionError("PHP failure was missed")
                operation = json.loads(publisher.journal.read_text())
                assert operation["target"] == target and operation["status"] == "restored"
            else:
                publisher.activate(target)
                post("Recovery", 200, request_id=key)
                publisher.activate(original, rollback=True)
            assert publisher.active() == original
            assert request("/" + asset) == (200, (export / asset).read_bytes())
            post("Recovery", 200, request_id=key)
            assert inventory(Path("/fixtures")) == before
    print("Release files, PHP 500 recovery, rollback, private state and retry passed")


def main():
    publisher = Publisher()
    release = publisher.active()
    assert release
    fake_release = "abcdef0-" + "0" * 64
    with publisher.locked():
        verify_archive_policy(publisher, fake_release)
        assert publisher.active() == release
    marker = request("/release-id.txt")
    assert marker == (200, (release + "\n").encode())
    valid = json.dumps({"token": CANARY, "chat_id": "-90000"})
    config = Path("/fixtures/config")
    config.chmod(0o750)
    os.chown(config, 0, 33)
    fixture(None)
    post("missing config", 200)
    fixture(None, mail_fail=True)
    post("missing config + mail failure", 500)
    fixture('{"secret":"' + CANARY, mail_fail=False)
    post("malformed config + mail success", 200)
    fixture(valid, '{"ok":true}', mail_fail=True, unsafe_mode=True)
    post("unsafe permissions", 500)
    fixture(valid, '{"ok":true}', mail_fail=True)
    post("Telegram success + mail failure", 200)
    fixture(valid, json.dumps({"ok": False, "description": CANARY}))
    post("Telegram failure + mail success", 200)
    fixture(valid, json.dumps({"description": CANARY}), mail_fail=True)
    post("both fail", 500)
    assert request("/send-form.php", {"name[]": "invalid"})[0] == 400
    for path in ("/telegram.json", "/tg-config.php", "/shared/config/telegram.json",
                 "/config/telegram.json", "/logs/leads.log", "/shared/logs/leads.log", "/leads/leads.log"):
        assert request(path)[0] in (403, 404), path

    logs = Path("/fixtures/logs")
    journal = logs / "leads.log"
    raw = journal.read_text()
    assert CANARY not in raw
    assert (journal.stat().st_mode & 0o777) == 0o600
    entries = [json.loads(line) for line in raw.splitlines()]
    delivery = [(entry["mail"], entry["telegram"]) for entry in entries if entry["event"] == "delivery"]
    assert delivery == [("ok", "skip"), ("fail", "skip"), ("ok", "config_error"),
                        ("fail", "config_error"), ("fail", "stub"), ("ok", "fail"), ("fail", "fail")]
    logs.chmod(0o755)
    try:
        post("unsafe journal", 503)
        assert journal.read_text() == raw
    finally:
        logs.chmod(0o700)
    verify_recovery(publisher, release, valid)
    print("PHP channels, private mounts, sanitized journal and HTTP denials passed")


if __name__ == "__main__":
    main()
