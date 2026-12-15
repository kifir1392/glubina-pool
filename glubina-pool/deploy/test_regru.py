"""No DNS, live credentials or host account required."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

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

    def get(self, host, path, token=None, expected=200):
        if host == r.static.HOST:
            self.assertEqual(expected, 401)
            return
        rid = self.p.active()
        public = self.p.public(rid)
        if token:
            file = public / path[1:]
            self.assertNotIn(token, file.read_text())
            if self.fail == rid:
                raise OSError("HTTPS")
            result = subprocess.check_output(["php", "-r",
                '$_SERVER["HTTP_X_PROBE"]=$argv[1];require $argv[2];', token, file])
            data = json.loads(result)
            self.assertEqual(data[0], rid)
            return json.dumps([rid, "8.3.37", "cgi-fcgi", data[3], "", "", "1", "1", "1", "2", "120"])
        return (public / (path[1:] or "index.html")).read_bytes()

    def build(self, label, asset=None):
        base = self.home / label
        out = base / "out"
        (out / "calculator").mkdir(parents=True)
        (out / "_next/static/chunks").mkdir(parents=True)
        for name in ("index.html", "calculator/index.html", "404.html"):
            (out / name).write_text("<head></head>" + label)
        (out / f"_next/static/chunks/{asset or label * 13}.js").write_text(label)
        php = base / "send-form.php"
        php.write_text("<?php echo 1;")
        archive = base / "release.tar.gz"
        job = release.build(out, php, label * 7, archive)
        (base / "job.json").write_text(json.dumps(job))
        self.p.import_file(archive, job["release"], job["sha256"])
        return job["release"]

    def initial(self):
        a = self.build("a")
        self.p.first(a)
        self.p.probe(a)
        self.p.save({"target": a, "previous": None}, "verified")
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
        self.p.activate(b)
        for rid in (b, a):
            if rid == a:
                self.p.activate(a, rollback=True)
            self.assertEqual(self.p.active(), rid)
            self.assertEqual(sorted(x.read_text() for x in self.p.public(rid).rglob("*.js")), ["a","b"])
            self.p.check(rid)
        self.assertFalse(any(self.root.rglob("probe-*")))
        self.assertFalse(list(self.p.incoming.iterdir()))

    def test_fault(self):
        a = self.initial()
        self.fail = self.build("b")
        with self.assertRaises(OSError):
            self.p.activate(self.fail)
        self.assertEqual(self.p.active(), a)
        self.assertFalse(any(self.root.rglob("probe-*")))
        name = "probe-" + "0"*48 + ".php"
        release.atomic_json(self.p.state / "probe.json", [a, name])
        self.p.public(a).chmod(0o755)
        (self.p.public(a) / name).touch()
        self.p.save({"target": self.fail, "previous": a}, "prepared")
        self.p.switch("current", self.fail)
        self.p.recover()
        self.assertEqual(self.p.active(), a)
        self.assertFalse(any(self.root.rglob("probe-*")))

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
