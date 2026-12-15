"""No DNS, live credentials or host account required."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import check_publication as audit
import regru as r
import release


class Host(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.home = Path(temp.name)
        self.addCleanup(temp.cleanup)
        self.root = self.home / "glubina-prod"
        self.root.mkdir(mode=0o700)
        r.check_target(self.root, r.HOST, hosting=True, initialize=True)
        self.p = r.HostPublisher(self.root)
        self.p.php = "php"
        self.p.rules = Path(__file__).parent.parent / "public/.htaccess"
        self.fail = None
        mock = patch.object(r, "get", self.get)
        mock.start()
        self.addCleanup(mock.stop)

    def fixture(self):
        web = self.p.web
        for directory in ("kp/2026", "leads", "_next/static/chunks"):
            (web / directory).mkdir(parents=True)
        for name in ("index.html", "send-form.php", "tg-config.php", "leads/old.log",
                     "kp/2026/offer.pdf", "_next/static/chunks/legacy.js"):
            (web / name).write_text("legacy")
        for folder in (self.p.shared, self.p.shared / "logs", self.p.shared / "config"):
            folder.mkdir(mode=0o700)
        config = self.p.shared / "config/telegram.json"
        config.write_text(json.dumps({"token": "12345:" + "x"*24, "chat_id": "0"}))
        config.chmod(0o600)
        self.p.quota_confirmed = True
        self.p.enroll()
        mock = patch.object(audit, "request", self.request)
        mock.start()
        self.addCleanup(mock.stop)

    def request(self, path, token=None):
        web = self.p.web
        if token:
            file = web / path[1:]
            self.assertNotIn(token, file.read_text())
            if self.fail == (web / "release-id.txt").read_text().strip():
                raise OSError("HTTPS")
            result = subprocess.check_output(["php", "-r",
                '$_SERVER["REQUEST_METHOD"]="GET";$_SERVER["HTTP_X_PROBE"]=$argv[1];require $argv[2];',
                token, file], env={"PATH": os.environ["PATH"]})
            data = json.loads(result)
            self.assertEqual(data[0], "shared-receipts-v1")
            data[3] = ["8.3.37", "cgi-fcgi", "", "", "1", "0", "1", "2", "120"]
            return 200, {"cache-control": "no-store", "content-type": "application/json"}, json.dumps(data)
        if path == "/send-form.php":
            return 405, {"cache-control": "no-store"}, b""
        if path == "/index.html?check=1":
            return 301, {"location": "/?check=1"}, b""
        if path == "/.htaccess":
            return 403, {}, b""
        file = web / path[1:]
        if file.is_dir():
            file /= "index.html"
        if not file.exists():
            return 404, {}, b""
        return 200, {"cache-control":"no-cache", "x-content-type-options":"nosniff"}, file.read_bytes()

    def get(self, host, path, token=None, expected=200):
        if host == r.static.HOST:
            self.assertEqual(expected, 401)
            return
        if path == "/send-form.php":
            self.assertEqual((self.p.web / "send-form.php").read_bytes(), r.DISABLED)
            return
        return (self.p.web / "index.html").read_bytes()

    def build(self, label, asset=None):
        base = self.home / label
        out = base / "out"
        (out / "calculator").mkdir(parents=True)
        (out / "_next/static/chunks").mkdir(parents=True)
        for name in ("index.html", "calculator/index.html", "404.html"):
            (out / name).write_text("<head></head>" + label)
        (out / f"_next/static/chunks/{asset or label * 13}.js").write_text(label)
        php = base / "send-form.php"
        php.write_bytes((Path(__file__).parent.parent / "server/send-form.php").read_bytes())
        archive = base / "release.tar.gz"
        job = release.build(out, php, label * 7, archive)
        (base / "job.json").write_text(json.dumps(job))
        self.p.import_file(archive, job["release"], job["sha256"])
        return job["release"]

    def initial(self):
        a = self.build("a")
        self.fixture()
        self.p.activate(a)
        return a

    def test_managed_rules(self):
        rid = self.build("a")
        public = self.p.public(rid)
        rules = public / ".htaccess"
        self.assertEqual(rules.read_bytes(), self.p.rules.read_bytes())
        self.assertNotIn(".htaccess", self.p.check(rid))
        self.assertEqual(rules.stat().st_mode & 0o777, 0o444)
        rules.chmod(0o644)
        rules.write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "Apache rules"):
            self.p.probe(rid, candidate=True)
        public.chmod(0o755)
        rules.unlink()
        with self.assertRaisesRegex(ValueError, "Apache rules"):
            self.p.check(rid)
        self.p.rules = self.home / "fake"
        self.p.rules.write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "wrong Apache rules"):
            self.build("b")

    def test_roundtrip(self):
        a = self.initial()
        b = self.build("b")
        archive = next((self.root / "history").glob("*/archive"))
        self.assertEqual((archive / "leads/old.log").read_text(), "legacy")
        self.assertFalse((self.p.web / "tg-config.php").exists())
        self.p.gate(a)
        receipt = self.p.shared / "logs/receipts-aa.json"
        receipt.write_text("{}")
        receipt.chmod(0o600)
        for rid in (b, a, None):
            self.p.activate(rid, rollback=rid != b)
            self.assertEqual(self.p.active(), rid)
            self.assertEqual(sorted(x.read_text() for x in self.p.web.rglob("*.js")), ["a", "b", "legacy"])
            self.assertEqual((self.p.web / "kp/2026/offer.pdf").read_text(), "legacy")
            self.assertEqual(receipt.read_text(), "{}")
            self.assertFalse((self.p.shared / "accept.json").exists())
            r.check_target(self.root, r.HOST, hosting=True)
        self.assertFalse((self.p.web / "leads").exists())
        self.assertFalse(any(self.p.web.rglob("probe-*")))
        self.assertFalse(list(self.p.incoming.iterdir()))

    def test_fault(self):
        self.fixture()
        self.fail = self.build("a")
        with self.assertRaises(ValueError):
            self.p.activate(self.fail)
        self.assertIsNone(self.p.active())
        self.assertEqual((self.p.web / "send-form.php").read_bytes(), r.DISABLED)
        self.assertFalse((self.p.web / "tg-config.php").exists())
        self.fail = None
        self.p.activate(self.build("b"))
        self.fail = self.build("c")
        before = self.p.active()
        with self.assertRaises(ValueError):
            self.p.activate(self.fail)
        self.assertEqual(self.p.active(), before)
        self.assertFalse(any(self.root.rglob("probe-*")))
        self.assertFalse(any(self.p.web.rglob("probe-*")))

    def test_interrupted(self):
        a = self.initial()
        b = self.build("b")
        original = r.move
        for event in ("archive", self.p.web.name, "probe"):
            def interrupt(src, dst):
                original(src, dst)
                if dst.name == event or (event == "probe" and dst.name.startswith("probe-")):
                    raise KeyboardInterrupt
            with patch.object(r, "move", interrupt), self.assertRaises(KeyboardInterrupt):
                self.p.activate(b)
            r.check_target(self.root, r.HOST, hosting=True)
            self.p.recover()
            self.p.recover()
            self.assertEqual(self.p.active(), a)
            self.assertFalse(any(self.p.web.rglob("probe-*")))

    def test_reject_unsafe(self):
        self.fixture()
        a = self.build("a")
        for name in ("shell.php", "file.php.jpg", "telegram.json", ".htaccess"):
            path = self.p.web / "kp" / name
            path.touch()
            with self.assertRaises(ValueError):
                self.p.activate(a)
            path.unlink()
        (self.p.web / "kp/alias").symlink_to(self.p.shared)
        with self.assertRaises(ValueError):
            self.p.activate(a)

    def test_audit(self):
        a = self.initial()
        files = self.p.check(a)
        self.assertEqual(audit.audit(self.p, a, files), 2)
        self.assertEqual(audit.audit(self.p, a, files, php_probe=True), 2)
        with patch.object(audit, "request", return_value=(200, {}, b"bad")):
            self.assertEqual(audit.audit(self.p, a, files), 1)
        with patch.object(audit, "request", side_effect=OSError):
            self.assertEqual(audit.audit(self.p, a, files), 2)
        with patch.object(audit, "request", side_effect=lambda path, token=None:
                          (200, {"content-type": "application/json", "cache-control": "no-store"}, b"{}")
                          if token else self.request(path)):
            self.assertEqual(audit.audit(self.p, a, files, quota=True, php_probe=True), 1)
        self.assertFalse(any(self.p.web.rglob("probe-*")))
        src = self.home / "a"
        bundle = self.home / "bundle"
        sha = release.digest(src / "release.tar.gz")
        checksum = r.static.build(src, bundle, a, sha)
        path = bundle / "static.json"
        audit.static_manifest(path, checksum, a, files, sha)
        data = json.loads(path.read_text())
        data["files"]["index.html"] = {"sha256": sha}
        path.write_text(json.dumps(data))
        with self.assertRaises(ValueError):
            audit.static_manifest(path, release.digest(path), a, files, sha)

    def test_configure_once(self):
        with patch.object(r.sys.stdin, "isatty", return_value=True), patch.object(
                r.getpass, "getpass", side_effect=["12345:" + "x"*24, "-123"]):
            self.p.configure()
            saved = release.inventory(self.p.shared)
            self.p.configure()
            self.assertEqual(release.inventory(self.p.shared), saved)
        self.assertEqual((self.p.shared / "config/telegram.json").stat().st_mode & 0o777, 0o600)

    def test_real_gate(self):
        a = self.initial()
        fixture = self.p.shared / "config/telegram-response.json"
        fixture.write_text('{"ok":true}')
        logs = self.p.shared / "logs"

        def post():
            code = """
                $_SERVER['REQUEST_METHOD']='POST';
                $_POST = ['name'=>'Synthetic', 'phone'=>'+7 (000) 000-00-00', 'consent'=>'1',
                          'ts'=>(string)(microtime(true)*1000-3000),
                          'request_id'=>'12345678-1234-4234-8234-123456789abc'];
                require $argv[1];
            """
            return json.loads(subprocess.check_output(
                ["php", "-d", "sendmail_path=/bin/false", "-r", code, self.p.web / "send-form.php"],
                env={"PATH": os.environ["PATH"], "GLUBINA_LAB": "1"}))["success"]

        self.assertFalse(post())
        self.assertEqual(release.inventory(logs), {})
        self.p.gate(a)
        self.assertTrue(post())
        saved = release.inventory(logs)
        self.assertTrue(any(name.startswith("receipts-") for name in saved))
        b = self.build("b")
        self.p.activate(b)
        self.assertFalse(post())
        self.p.gate(b)
        self.assertTrue(post())
        self.p.activate(a, rollback=True)
        self.assertFalse(post())
        self.p.gate(a)
        self.assertTrue(post())
        self.assertEqual(release.inventory(logs), saved)

    def test_cli_production(self):
        self.fixture()
        rid = self.build("a")
        attempt = "1" * 32
        upload = self.home / "glubina-uploads/production" / attempt
        upload.mkdir(parents=True)
        archive = upload / "release.tar.gz"
        archive.write_bytes((self.home / "a/release.tar.gz").read_bytes())
        sha = release.digest(archive)

        def invoke(action, *args):
            with patch.object(Path, "home", return_value=self.home), patch.object(
                    r.sys, "argv", ["regru", "production", action, *args, "--quota-confirmed"]), \
                    patch.object(r.sys.stdin, "isatty", return_value=True), \
                    patch("builtins.input", return_value=" ".join([r.HOST, action, *args[:2]])), \
                    patch.object(r.HostPublisher, "php", "php"), patch.object(r.HostPublisher, "rules", self.p.rules):
                r.main()

        invoke("publish", rid, sha, attempt)
        self.assertEqual(self.p.active(), rid)
        invoke("enable", rid)
        self.assertTrue((self.p.shared / "accept.json").exists())
        invoke("rollback", "legacy")
        self.assertIsNone(self.p.active())
        self.assertFalse((self.p.shared / "accept.json").exists())

    def test_collision(self):
        a = self.initial()
        with self.assertRaisesRegex(ValueError, "collision"):
            self.p.activate(self.build("b", "a"*13))
        self.assertEqual(self.p.active(), a)

    def test_guards(self):
        with self.p.locked(), self.assertRaises(BlockingIOError), self.p.locked():
            pass
        with patch("os.statvfs") as fs:
            fs.return_value.f_bavail = 0
            fs.return_value.f_frsize = 1
            with self.assertRaises(ValueError):
                r.capacity(self.root, 1, 1)
        with self.assertRaises(ValueError):
            r.check_target(self.root, r.static.HOST, hosting=True)
        (self.root / "escape").symlink_to(self.home)
        with self.assertRaises(ValueError):
            r.check_target(self.root, r.HOST, hosting=True)

    def test_stage(self):
        rid = self.build("a")
        src = self.home / "a"
        bundle = self.home / "bundle"
        sha = r.static.build(src, bundle, rid, release.digest(src / "release.tar.gz"))
        web = self.home / "web"
        web.mkdir()
        (web / "original").touch()
        root = self.home / "stage"
        root.mkdir()
        args = bundle, rid, sha
        rename = Path.rename
        def interrupt(path, dst):
            if path == root / "new":
                raise KeyboardInterrupt
            return rename(path, dst)
        with patch.object(Path, "rename", interrupt), self.assertRaises(KeyboardInterrupt):
            r.stage(root, web, "install", *args)
        self.assertFalse(web.exists())
        r.stage(root, web, "recover")
        self.assertTrue((web / "original").exists())
        r.stage(root, web, "install", *args)
        r.stage(root, web, "recover")
        self.assertTrue((web / "original").exists())
        r.stage(root, web, "install", *args)
        r.stage(root, web, "accept", *args)
        self.assertFalse((root / "old").exists())

    def test_cli_staging(self):
        rid = self.build("a")
        attempt = "0"*32
        src = self.home / "a"
        bundle = self.home / "glubina-uploads/staging" / attempt
        bundle.parent.mkdir(parents=True)
        sha = r.static.build(src, bundle, rid, release.digest(src / "release.tar.gz"))
        web = self.home / "www" / r.static.HOST
        web.mkdir(parents=True)

        def invoke(action, *args):
            with patch.object(Path, "home", return_value=self.home), patch.object(
                    r.sys, "argv", ["regru", "staging", action, *args]):
                r.main()

        invoke("init")
        invoke("install", rid, sha, attempt)

        def response(host, path, **options):
            self.assertEqual(host, r.static.HOST)
            if options.get("expected") or options.get("method"):
                return
            return (web / path[1:] / "index.html" if path.endswith("/") else web / path[1:]).read_bytes()

        with patch.object(r, "get", response), patch.object(r.sys.stdin, "isatty", return_value=True), \
                patch("builtins.input", side_effect=[f"{r.static.HOST} accept {rid} {sha}", "fixture"]), \
                patch.object(r.getpass, "getpass", return_value="fixture"):
            invoke("accept", rid, sha, attempt)
        self.assertFalse((self.home / "glubina-staging/old").exists())
        web.rename(self.home / "replaced")
        web.mkdir()
        with self.assertRaises(ValueError):
            invoke("install", rid, sha, attempt)

    def test_private(self):
        public = self.p.public("a"*7 + "-" + "0"*64)
        public.mkdir(parents=True)
        shared = self.home / "glubina-shared"
        shared.mkdir(mode=0o700)
        code = (Path(__file__).parent.parent / "server/send-form.php").read_text()
        script = public / "check.php"
        script.write_text('<?php ' + code[code.index("function sharedDirectory"):code.index("function privateFile")]
                          + 'echo sharedDirectory() ?? "closed";')
        def check(**env):
            return subprocess.check_output(["php", script], env={"PATH": os.environ["PATH"], **env}).decode()
        self.assertEqual(check(), str(shared))
        self.assertEqual(check(GLUBINA_SHARED=str(self.root)), "closed")
        self.assertEqual(check(GLUBINA_SHARED=str(shared) + "/."), "closed")
        shared.chmod(0o755)
        self.assertEqual(check(), "closed")


if __name__ == "__main__":
    unittest.main()
