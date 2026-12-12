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

from release import Publisher, build, digest

ORIGIN = "apache"
CANARY = "240002:" + "Lab_secret_fixture_" * 2


def request(path, fields=None):
    connection = http.client.HTTPSConnection(ORIGIN, 8443, timeout=5,
                                              context=ssl._create_unverified_context())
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
    print("PHP channels, private mounts, sanitized journal and HTTP denials passed")


if __name__ == "__main__":
    main()
