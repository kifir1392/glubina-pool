"""Acceptance suite. Run only on a fresh, disposable Compose project."""
import concurrent.futures
import hashlib
from http import client
import io
import json
import os
from pathlib import Path
import ssl
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
from types import SimpleNamespace
from urllib.parse import urlencode

from release import Publisher, build, digest

COMMAND = [sys.executable, "/tools/release.py"]
HANDLER = Path("/inputs/send-form.php")


def http(path, status=200, data=None, port=8443):
    if port == 8443:
        connection = client.HTTPSConnection(
            "apache", port, context=ssl.create_default_context(cafile="/trust/lab.crt"), timeout=5)
    else:
        connection = client.HTTPConnection("apache", port, timeout=5)
    try:
        connection.request("POST" if data else "GET", path, data,
                           {"Content-Type": "application/x-www-form-urlencoded"})
        response = connection.getresponse()
        body = response.read()
        allowed = status if isinstance(status, tuple) else (status,)
        if response.status not in allowed:
            raise AssertionError(f"{path}: HTTP {response.status}, expected {status}")
        return body, response.headers
    finally:
        connection.close()


class Acceptance(unittest.TestCase):
    def setUp(self):
        self.publisher = Publisher()
        self.assertIsNone(self.publisher.active(), "use a fresh test Compose project")
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.work = Path(work.name)

    def artifact(self, label):
        export = self.work / label
        (export / "calculator").mkdir(parents=True)
        (export / "_next/static").mkdir(parents=True)
        asset = f"/_next/static/{label}.js"
        (export / asset[1:]).write_text(f"/* {label} */")
        (export / "index.html").write_text(f'<script src="{asset}"></script>{label}')
        (export / "404.html").write_text("missing")
        (export / "calculator/index.html").write_text(label)
        archive = self.work / f"{label}.tar.gz"
        release = build(export, HANDLER, "abcdef0", archive)
        self.publisher.receive(label, io.BytesIO(archive.read_bytes()))
        return release, archive, asset

    def publish(self, attempt, release):
        self.publisher.verify_archive(attempt, release["release"], release["sha256"])
        self.publisher.activate(release["release"])

    def current(self):
        return http("/release-id.txt")[0].decode().strip()

    def post(self, name):
        data = urlencode({"name": name, "phone": "+7 (000) 000-00-00", "consent": "1",
                          "ts": int(time.time() * 1000) - 3000})
        self.assertTrue(json.loads(http("/send-form.php", data=data)[0])["success"])

    def reject_mutations(self, release, original):
        with tarfile.open(original) as archive:
            entries = {item.name: archive.extractfile(item).read() for item in archive}
        manifest = entries["manifest.json"]
        duplicate_manifest = b'{"index.html":[0,""],' + manifest[1:]
        cases = {
            "duplicate-manifest": [("manifest.json", duplicate_manifest)],
            "missing": [("public/404.html", None)],
            "extra": [("public/extra", b"extra")],
            "changed": [("public/index.html", b"changed")],
            "traversal": [("public/../outside", b"outside")],
            "absolute": [("/absolute", b"outside")],
            "duplicate": [("public/index.html", entries["public/index.html"])],
            "link": [("public/link", b"")],
            "special": [("public/pipe", b"")],
            "collision": [],
        }
        for name, changes in cases.items():
            with self.subTest(archive=name):
                output = self.work / name
                with tarfile.open(output, "w:gz") as archive:
                    combined = [(key, value) for key, value in entries.items()
                                if not (name in {"missing", "changed", "duplicate-manifest"} and key == changes[0][0])]
                    for key, value in combined + changes:
                        if value is None:
                            continue
                        entry = tarfile.TarInfo(key)
                        entry.size = len(value)
                        if key == "public/link":
                            entry.type, entry.linkname = tarfile.SYMTYPE, "/etc/passwd"
                        if key == "public/pipe":
                            entry.type = tarfile.FIFOTYPE
                        archive.addfile(entry, io.BytesIO(value))
                with output.open("rb") as stream:
                    self.publisher.receive(name, stream)
                expected = digest(output)
                target = release["release"] if name == "collision" else "fffffff-" + release["release"].split("-")[1]
                if name == "duplicate-manifest":
                    target = "fffffff-" + hashlib.sha256(duplicate_manifest).hexdigest()
                with self.assertRaises((ValueError, FileNotFoundError)):
                    self.publisher.verify_archive(name, target, expected)

    def test_release_lifecycle(self):
        p = self.publisher
        a, archive, asset_a = self.artifact("a")
        b, _, asset_b = self.artifact("b")
        a_id, b_id = a["release"], b["release"]

        with p.locked():
            self.publish("a", a)
        self.assertEqual(self.current(), a_id)
        self.assertIn("https://127.0.0.1:4443/calculator/", http("/calculator/", 301, port=8080)[1]["Location"])
        self.assertIn("max-age=3888000", http(asset_a)[1]["Cache-Control"])
        self.post("Synthetic Home A")

        with p.locked():
            for args in (["publish", "b", b_id, b["sha256"]], ["rollback", a_id]):
                contender = subprocess.run(COMMAND + args, capture_output=True, timeout=5)
                self.assertNotEqual(contender.returncode, 0)
                self.assertIn(b"Resource temporarily unavailable", contender.stderr)
                self.assertEqual(self.current(), a_id)
            partial = p.incoming / "partial/archive.tar.gz"
            with subprocess.Popen(COMMAND + ["receive", "partial"], stdin=subprocess.PIPE) as upload:
                try:
                    upload.stdin.write(b"partial")
                    upload.stdin.flush()
                    for _ in range(100):
                        if partial.exists():
                            break
                        time.sleep(0.01)
                    self.assertTrue(partial.exists(), "receiver did not open the attempt")
                finally:
                    upload.kill()
            with self.assertRaisesRegex(ValueError, "incomplete"):
                p.verify_archive("partial", b_id, b["sha256"])
            p.discard("partial")
            self.assertFalse(partial.exists())
            capacity = SimpleNamespace(f_bavail=1, f_frsize=4096)
            with patch("release.os.statvfs", return_value=capacity):
                with self.assertRaisesRegex(ValueError, "insufficient space"):
                    p.receive("low-space", io.BytesIO(b"partial"))
            with self.assertRaisesRegex(ValueError, "incomplete"):
                p.verify_archive("low-space", b_id, b["sha256"])
            self.assertEqual(self.current(), a_id)
            p.receive("truncated", io.BytesIO(archive.read_bytes()[:64]))
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                p.verify_archive("truncated", a_id, a["sha256"])
            self.reject_mutations(a, archive)
            p.verify_archive("b", b_id, b["sha256"])

            stop = threading.Event()
            ready = threading.Event()
            def poll():
                observed = []
                while not stop.is_set():
                    observed.append(self.current())
                    ready.set()
                return observed

            with concurrent.futures.ThreadPoolExecutor() as pool:
                monitor = pool.submit(poll)
                try:
                    self.assertTrue(ready.wait(5))
                    p.activate(b_id)
                    self.assertEqual(self.current(), b_id)
                    self.assertIn(b"a", http(asset_a)[0])
                    self.post("Synthetic Calculator B")
                    p.activate(a_id, rollback=True)
                    self.assertIn(b"b", http(asset_b)[0])
                finally:
                    stop.set()
                observed = monitor.result()
                self.assertGreater(len(observed), 2)
                self.assertEqual(set(observed), {a_id, b_id})

        # Abrupt process exit after the atomic rename and before HTTP verification.
        code = """import os, sys
from release import Publisher
p = Publisher()
switch = p.switch
def crash(link, release):
    switch(link, release)
    if link == 'current':
        os._exit(73)
p.switch = crash
with p.locked():
    p.activate(sys.argv[1])
"""
        interrupted = subprocess.run([sys.executable, "-c", code, b_id], cwd="/tools")
        self.assertEqual(interrupted.returncode, 73)
        self.assertEqual(self.current(), b_id)
        self.assertEqual(json.loads(p.journal.read_text())["status"], "prepared")
        subprocess.run(COMMAND + ["publish", "b", b_id, b["sha256"]], check=True)

        with p.locked():
            p.activate(a_id, rollback=True)
            switch, probe = p.switch, p.probe

            def refuse_activation(link, release):
                if link == "current":
                    raise PermissionError("injected activation rename failure")
                switch(link, release)

            def bad_probe(release, candidate=False):
                if release == b_id and not candidate:
                    http("/missing-after-switch")
                probe(release, candidate)

            def refuse_rollback(link, release):
                if link == "current" and release == a_id:
                    raise PermissionError("injected rollback rename failure")
                switch(link, release)

            with patch.object(p, "switch", refuse_activation):
                with self.assertRaises(PermissionError):
                    p.activate(b_id)
            self.assertEqual(self.current(), a_id)
            with patch.object(p, "probe", bad_probe):
                with self.assertRaisesRegex(AssertionError, "HTTP 404"):
                    p.activate(b_id)
                self.assertEqual(self.current(), a_id)
                with patch.object(p, "switch", refuse_rollback):
                    with self.assertRaisesRegex(PermissionError, "rollback"):
                        p.activate(b_id)
            self.assertEqual(self.current(), b_id)
            self.assertEqual(json.loads(p.journal.read_text())["status"], "blocked")
            with self.assertRaisesRegex(ValueError, "blocked"):
                p.recover()
            self.assertTrue(p.public(a_id).is_dir() and p.public(b_id).is_dir())

        for path in ("/shared/config/tg-config.php", "/tg-config.php", "/leads/leads.log",
                     "/shared/logs/leads.log", "/state/operation.json", "/incoming/b/archive.tar.gz",
                     f"/releases/{a_id}/public/index.html"):
            http(path, (403, 404))

        code = """from pathlib import Path
import os, sys
uid = int(sys.argv[1])
os.setgid(uid)
os.setuid(uid)
public, state, incoming = map(Path, sys.argv[2:])
assert os.access(public / 'index.html', os.R_OK)
assert not os.access(public / 'index.html', os.W_OK)
assert not os.access(public, os.W_OK)
assert not os.access(state, os.R_OK)
assert os.access(incoming, os.W_OK) == (uid == 10001)
"""
        for uid in (33, 10001):
            subprocess.run([sys.executable, "-c", code, str(uid), str(p.public(a_id)),
                            str(p.state), str(p.incoming)], check=True)


if __name__ == "__main__":
    unittest.main()
