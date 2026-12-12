"""Test the legacy entry point through a PTY with fake npm and curl."""
import errno
import json
import os
from pathlib import Path
import pty
import select
import shutil
import subprocess
import sys
import tempfile
import time

PASSWORD = "Lab-test-password-" + "x" * 12 + '"\\'
SCRIPT = Path(__file__).resolve().parents[1] / "scripts/publish.mjs"


def run(script, env, answer):
    terminal, child = pty.openpty()
    try:
        process = subprocess.Popen([sys.argv[1], script, "--publish-production"],
                                   stdin=child, stdout=child, stderr=child, env=env)
        os.close(child)
        output = b""
        deadline = time.monotonic() + 15
        try:
            while time.monotonic() < deadline and select.select([terminal], [], [], 1)[0]:
                try:
                    output += os.read(terminal, 8192)
                except OSError as error:
                    if error.errno == errno.EIO:
                        break
                    raise
                if answer and b"]:" in output:
                    os.write(terminal, answer)
                    answer = None
            return process.wait(timeout=2), output.decode()
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()
    finally:
        os.close(terminal)


with tempfile.TemporaryDirectory() as work:
    root = Path(work)
    app = root / "repo/app"
    (app / "scripts").mkdir(parents=True)
    (app / "server").mkdir()
    (app / "out").mkdir()
    (app / "server/send-form.php").write_text("<?php")
    (app / "server/tg-config.php").write_text(PASSWORD)
    (app / "out/index.html").write_text("test page")
    script = shutil.copyfile(SCRIPT, app / "scripts/publish.mjs")
    credentials = {"host": "synthetic.invalid", "user": "test", "password": PASSWORD}
    config = root / "publish-config.json"
    config.write_text(json.dumps(credentials))
    config.chmod(0o600)
    tools = root / "bin"
    tools.mkdir()
    (tools / "npm").write_text('#!/bin/sh\ntest -z "$GLUBINA_PUBLISH_CONFIG"\n')
    capture = root / "curl.calls"
    (tools / "curl").write_text(f"""#!{sys.executable}
import json, os, sys
assert 'GLUBINA_PUBLISH_CONFIG' not in os.environ
with open({str(capture)!r}, 'a') as calls:
    calls.write(json.dumps([sys.argv[1:], sys.stdin.read()]) + '\\n')
print('FAKE-CURL-DIAGNOSTIC', file=sys.stderr)
""")
    for tool in tools.iterdir():
        tool.chmod(0o700)

    env = dict(os.environ, PATH=f"{tools}:{os.environ['PATH']}", GLUBINA_PUBLISH_CONFIG=str(config))
    status, output = run(script, env, b"y\n")
    assert status == 0, output
    assert PASSWORD not in output and "FAKE-CURL-DIAGNOSTIC" not in output
    calls = [json.loads(line) for line in capture.read_text().splitlines()]
    assert len(calls) == 2
    for args, stdin in calls:
        assert args[:3] == ["--disable", "--config", "-"]
        assert "--ssl-reqd" in args and "-k" not in args and "--user" not in args
        assert PASSWORD not in " ".join(args) and "tg-config" not in " ".join(args)
        assert stdin == "user = " + json.dumps("test:" + PASSWORD) + "\n"

    config.chmod(0o644)
    status, output = run(script, env, b"y\n")
    assert status == 1 and "GLUBINA_PUBLISH_CONFIG" in output and PASSWORD not in output
    in_repo = app / "server/publish-config.json"
    in_repo.write_text(json.dumps(credentials))
    in_repo.chmod(0o600)
    status, output = run(script, dict(env, GLUBINA_PUBLISH_CONFIG=str(in_repo)), b"y\n")
    assert status == 1 and "GLUBINA_PUBLISH_CONFIG" in output and PASSWORD not in output
    config.chmod(0o600)
    (app / "out/ordinary.txt").write_text(PASSWORD)
    status, output = run(script, env, b"y\n")
    assert status == 1 and "признак приватных реквизитов" in output and PASSWORD not in output
    assert len(capture.read_text().splitlines()) == 2
    print("Publish configuration isolation, TLS flags, stdin credentials and safe output passed")
