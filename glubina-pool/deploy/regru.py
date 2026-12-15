"""Single-account REG.RU executor. Run from a trusted interactive shell."""
import argparse
import base64
import getpass
import contextlib
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import stat
import subprocess
import sys
import tempfile

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))

import static_bundle as static
from delivery_guard import check_target, run
from release import (Publisher, RELEASE, STATIC, atomic_json, digest, inventory,
                     require, sync_dir, verify_manifest)

HOST = "glubina-pool.ru"


def get(host, path, token=None, expected=200, *, auth=None, method="GET"):
    with contextlib.closing(http.client.HTTPSConnection(host, timeout=12)) as conn:
        headers = {"X-Probe": token} if token else {}
        if auth:
            require(host == static.HOST, "wrong authentication target")
            headers["Authorization"] = "Basic " + auth
        conn.request(method, path, headers=headers)
        response = conn.getresponse()
        require(response.status in (expected if isinstance(expected, tuple) else (expected,)),
                f"HTTPS {method} returned {response.status}")
        if expected == 401:
            require(response.getheader("WWW-Authenticate", "").lower().startswith("basic "),
                    "missing Basic Auth challenge")
            return
        if token:
            require("no-store" in response.getheader("Cache-Control", ""), "cacheable probe")
        return response.read(32 * 1024**2)


def audit_stage(bundle, rid, sha):
    record = static.verify(bundle, sha)
    require(record["release"] == rid and sys.stdin.isatty(), "wrong ID or no terminal")
    user = input("Preview user > ")
    auth = base64.b64encode((user + ":" + getpass.getpass()).encode()).decode()
    for path in ("/", "/calculator/"):
        get(static.HOST, path, expected=401)
        get(static.HOST, path, auth=auth, method="HEAD")
    for path in ("/static.json", "/.htaccess", "/probe.php", "/campaigns.json", "/send-form.php"):
        get(static.HOST, path, auth=auth, expected=(403, 404))
    get(static.HOST, "/index.html", auth=auth, method="POST", expected=(403, 405))
    for name, value in record["files"].items():
        path = "/" + name.removesuffix("index.html")
        data = get(static.HOST, path, auth=auth)
        require([len(data), hashlib.sha256(data).hexdigest()] == value, "web inventory mismatch")
    print("Authenticated preview verified", rid)


DISABLED = b"<?php header('Cache-Control: no-store'); http_response_code(503); exit;"
DENY_FORM = b'\n<Files "send-form.php">\nRequire all denied\n</Files>\n'


def safe_asset(path):
    return (path.name.lower() not in ("telegram.json", "tg-config.json", "config.json")
            and not path.name.lower().startswith("receipts-")
            and not any(part.startswith(".") or "\\" in part for part in path.parts)
            and not re.search(r"\.(?:php\d*|phtml|phar|cgi|pl|shtml)(?:\.|$)", str(path), re.I)
            and path.suffix.lower() in {".html", ".htm", ".js", ".css", ".txt", ".json", ".xml",
                                        ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif",
                                        ".woff", ".woff2", ".ttf", ".ico", ".pdf", ".mp4", ".webm"})


def safe_tree(root):
    require(root.is_dir() and not root.is_symlink(), "invalid directory")
    for path in root.rglob("*"):
        require(static.regular(path, directory=path.is_dir())
                and path.lstat().st_dev == root.stat().st_dev, "unexpected link or device")


def move(src, dst):
    require(not dst.exists() and not dst.is_symlink(), "occupied destination")
    src.rename(dst)
    sync_dir(src.parent)
    sync_dir(dst.parent)


def capacity(root, size, count):
    fs = os.statvfs(root)
    require(fs.f_bavail * fs.f_frsize >= size + count * fs.f_frsize + 8388608
            and fs.f_favail >= count + 32, "insufficient space or inodes")


class HostPublisher(Publisher):
    hosted = True
    quota_confirmed = False
    cache_confirmed = False
    php = "/opt/php/8.3/bin/php"

    # Git public/.htaccess, transferred separately with the trusted executor.
    rules = Path(__file__).with_name("production.htaccess")
    rules_sha = "3afb98065ce5279d988afc414e6c3d8a7e1459485d0f8be26b4521eb77b22e24"

    def write_managed(self, public, release):
        super().write_managed(public, release)
        require(static.regular(self.rules), "invalid Apache rules source")
        data = self.rules.read_bytes()
        require(hashlib.sha256(data).hexdigest() == self.rules_sha, "wrong Apache rules")
        with (public / ".htaccess").open("xb") as output:
            output.write(data)

    def check(self, rid):
        public = self.public(rid)
        manifest = (public.parent / "manifest.json").read_bytes()
        original = json.loads(manifest)
        verify_manifest(manifest, rid, original)
        actual = inventory(public)
        rules = public / ".htaccess"
        require(".htaccess" not in original and rules.is_file() and static.regular(rules)
                and actual.pop(".htaccess")[1] == self.rules_sha, "Apache rules mismatch")
        require(actual.pop("release-id.txt", None) and
                (public / "release-id.txt").read_bytes() == (rid + "\n").encode(), "bad ID")
        for name, value in original.items():
            require(actual.pop(name, None) == value, "original content changed")
        for name, value in actual.items():
            asset = self.assets / name.removeprefix(STATIC)
            require(name.startswith(STATIC) and asset.samefile(public / name)
                    and digest(asset) == value[1], "unmanaged extra file")
        return original

    def retain_assets(self, rid):
        # Reconstruct the cache inventory only from ID-bound original manifests.
        expected = {}
        # A rejected candidate must never poison rollback to a known good ID.
        ledger = self.state / "assets.json"
        ids = set(json.loads(ledger.read_text())) if ledger.exists() else set()
        ids.add(rid)
        for release_id in sorted(ids):
            folder = self.public(release_id).parent
            raw = (folder / "manifest.json").read_bytes()
            files = json.loads(raw)
            verify_manifest(raw, folder.name, files)
            for name, value in files.items():
                if name.startswith(STATIC):
                    key = name[len(STATIC):]
                    require(expected.setdefault(key, value) == value, "asset collision")
        for key, value in inventory(self.assets).items():
            require(expected.get(key) == value, "corrupt asset cache")
        capacity(self.root, 0, len(expected) * 2)
        atomic_json(ledger, sorted(ids))
        super().retain_assets(rid)
        public = self.public(rid)
        for key, value in inventory(self.assets).items():
            target = public / STATIC / key
            if target.exists():
                require(digest(target) == value[1], "asset collision")
                continue
            parent = target.parent
            while not parent.exists():
                parent = parent.parent
            parent.chmod(0o755)
            try:
                target.parent.mkdir(parents=True, exist_ok=True)
                os.link(self.assets / key, target)
                sync_dir(target.parent)
            finally:
                parent.chmod(0o555)
        self.check(rid)

    @property
    def web(self):
        return self.root.parent / "www" / HOST

    @property
    def shared(self):
        return self.root.parent / "glubina-shared"

    def configure(self):
        # Never overwrite existing secrets or take credentials in argv.
        for folder in (self.shared, self.shared / "logs", self.shared / "config"):
            folder.mkdir(mode=0o700, exist_ok=True)
            require(folder.resolve(strict=True) == folder and folder.stat().st_mode & 0o777 == 0o700,
                    "invalid private directory")
        path = self.shared / "config/telegram.json"
        if path.exists():
            return self.private()
        require(sys.stdin.isatty(), "interactive configuration required")
        token = getpass.getpass("New bot token > ")
        chat = getpass.getpass("Chat ID > ")
        require(re.fullmatch(r"[0-9]{5,20}:[A-Za-z0-9_-]{20,100}", token)
                and re.fullmatch(r"-?[0-9]{1,20}", chat), "invalid private configuration")
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        with os.fdopen(fd, "w") as out:
            json.dump({"token": token, "chat_id": chat}, out)
            out.flush()
            os.fsync(out.fileno())
        sync_dir(path.parent)

    def private(self):
        for folder in (self.shared, self.shared / "logs", self.shared / "config"):
            require(folder.resolve(strict=True) == folder and folder.is_dir()
                    and folder.stat().st_mode & 0o777 == 0o700, "private directory permissions")
        config = self.shared / "config/telegram.json"
        require(static.regular(config) and config.stat().st_mode & 0o777 == 0o600,
                "private configuration required")
        for path in (self.shared / "logs").iterdir():
            require(static.regular(path) and not path.stat().st_mode & 0o077, "unsafe private log")
        require(not (self.shared / "accept.json").is_symlink(), "invalid gate")

    def gate(self, rid=None):
        path = self.shared / "accept.json"
        require(self.shared.resolve(strict=True) == self.shared, "invalid private path")
        if rid is None:
            path.unlink(missing_ok=True)
            sync_dir(self.shared)
        else:
            self.private()
            require(self.active() == rid and RELEASE.fullmatch(rid), "wrong live release")
            with tempfile.NamedTemporaryFile(dir=self.shared, delete=False) as out:
                out.write(json.dumps(rid).encode())
                out.flush()
                os.fsync(out.fileno())
            os.replace(out.name, path)
            sync_dir(self.shared)

    def enroll(self):
        self.validate_web()
        require(not self.journal.exists() and not (self.web / "release-id.txt").exists()
                and (self.web / "index.html").is_file() and (self.web / "send-form.php").is_file(),
                "unexpected initial site")
        atomic_json(self.journal, {"status": "idle", "active": None, "inode": self.web.stat().st_ino})

    def validate_web(self):
        require(self.web.resolve() == self.web and not self.web.is_symlink()
                and self.web.parent.stat().st_dev == self.root.stat().st_dev, "unsafe web path")
        if self.web.exists():
            safe_tree(self.web)

    def active(self):
        self.validate_web()
        state = json.loads(self.journal.read_text())
        require(state["status"] == "idle" and self.web.stat().st_ino == state["inode"],
                "unexpected directory or pending recovery")
        rid = state["active"]
        marker = self.web / "release-id.txt"
        if rid:
            require(RELEASE.fullmatch(rid) and marker.read_bytes() == (rid + "\n").encode(),
                    "wrong live ID")
        else:
            require(not marker.exists(), "unexpected release")
        return rid

    def import_file(self, source, rid, sha):
        attempt = secrets.token_hex(16)
        try:
            with source.open("rb") as stream:
                self.receive(attempt, stream)
            self.verify_archive(attempt, rid, sha)
            self.probe(rid, candidate=True)
        finally:
            if (self.incoming / attempt).exists():
                self.discard(attempt)

    def probe(self, rid, candidate=False):
        files = self.check(rid)
        if candidate:
            require(not any(n == "kp" or n.startswith("kp/") for n in files), "reserved kp path")
            subprocess.run([self.php, "-l", str(self.public(rid) / "send-form.php")],
                           check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return
        from check_publication import audit
        require(audit(self, rid, files, php_probe=True, quota=self.quota_confirmed,
                      cache_confirmed=self.cache_confirmed) == 0, "live acceptance failed")

    def finish(self, rid):
        atomic_json(self.journal, {"status": "idle", "active": rid, "inode": self.web.stat().st_ino})

    def recover(self):
        from check_publication import cleanup
        self.validate_web()
        cleanup(self)
        op = json.loads(self.journal.read_text())
        if op["status"] != "idle":
            require(op["status"] == "switch" and re.fullmatch("[a-f0-9]{32}", op["tx"]),
                    "unknown operation")
            work = self.root / "history" / op["tx"]
            self.gate()
            if self.web.exists() and self.web.stat().st_ino == op["before"]:
                require(not (work / "archive").exists(), "unexpected archive")
            else:
                require((work / "archive").stat().st_ino == op["before"], "wrong archive")
                if self.web.exists() and self.web.stat().st_ino == op["after"]:
                    move(self.web, work / "failed")
                if not self.web.exists():
                    fallback = work / "fallback"
                    require(fallback.stat().st_ino == op["backup"] and
                            inventory(fallback) == op["fallback"], "recovery copy changed")
                    move(fallback, self.web)
                require(self.web.stat().st_ino == op["backup"] and inventory(self.web) == op["fallback"],
                        "unexpected restored directory")
            self.finish(op["previous"])
        self.active()
        for folder in self.state.glob("extract-*"):
            for directory, _, _ in os.walk(folder):
                Path(directory).chmod(0o700)
            shutil.rmtree(folder)
        for folder in self.incoming.iterdir():
            self.discard(folder.name)

    def activate(self, rid, rollback=False):
        require(self.quota_confirmed, "account quota confirmation required")
        previous = self.active()
        require(previous != rid, "already active")
        if rid is None:
            require(rollback and previous, "no legacy rollback")
            saved = json.loads((self.state / "legacy.json").read_bytes())
            require(re.fullmatch("[a-f0-9]{32}", saved["tx"]), "invalid legacy record")
            source = self.root / "history" / saved["tx"] / "fallback"
            require(inventory(source) == saved["files"] and (source / "send-form.php").read_bytes()
                    == DISABLED, "unsafe legacy rollback")
        else:
            self.private()
            self.probe(rid, candidate=True)
            if rollback:
                require((self.state / (rid + ".verified")).is_file(), "unverified rollback target")
            self.retain_assets(rid)
            source = self.public(rid)
        live = inventory(self.web)
        if previous:
            self.check(previous)
            for name, value in inventory(self.public(previous)).items():
                require(live.get(name) == value, "active release changed")
        else:
            require("index.html" in live and "send-form.php" in live, "incomplete legacy site")
        expected = inventory(source)
        if rid is None:
            expected = {n: v for n, v in expected.items() if not n.startswith("kp/")}
        require(any(n.startswith("kp/") for n in live), "missing existing proposals")
        static_files = {n: v for n, v in live.items() if n.startswith(("kp/", STATIC))}
        for name, value in static_files.items():
            require(safe_asset(Path(name)) and expected.setdefault(name, value) == value,
                    "unsafe or conflicting public resource")
        # Never put legacy logs, PHP or configuration back into a public directory.
        restore = dict(live) if previous else {
            n: v for n, v in live.items() if safe_asset(Path(n)) and
            Path(n).parts[0].lower() not in ("leads", "logs", "config", "private", "shared", "secrets")
        }
        for name, value in expected.items():
            if name.startswith(STATIC):
                require(restore.setdefault(name, value) == value, "rollback asset collision")
        total = list(expected.values()) + list(restore.values())
        capacity(self.root, sum(v[0] for v in total), 2 * len(total))
        tx = secrets.token_hex(16)
        work = self.root / "history" / tx
        work.mkdir(parents=True, mode=0o700)
        new, fallback = work / "new", work / "fallback"
        for folder, items, primary, extra in ((new, expected, source, self.web),
                                               (fallback, restore, self.web, source)):
            folder.mkdir(mode=0o755)
            for name in items:
                path = folder / name
                path.parent.mkdir(parents=True, exist_ok=True)
                src = primary / name
                if folder == new and name.startswith("kp/"):
                    src = self.web / name
                shutil.copyfile(src if src.is_file() else extra / name, path)
                path.chmod(0o644)
            for directory, _, _ in os.walk(folder):
                Path(directory).chmod(0o755)
            require(inventory(folder) == items, "prepared directory mismatch")
        if previous is None:
            (fallback / "send-form.php").write_bytes(DISABLED)
            (fallback / ".htaccess").write_bytes((source / ".htaccess").read_bytes() + DENY_FORM)
            for name in ("send-form.php", ".htaccess"):
                (fallback / name).chmod(0o644)
        require(inventory(self.web) == live and self.active() == previous, "site changed during preparation")
        atomic_json(work / "inventory.json", live)
        self.gate()
        op = {"status": "switch", "tx": tx, "previous": previous, "target": rid,
              "before": self.web.stat().st_ino, "after": new.stat().st_ino,
              "backup": fallback.stat().st_ino, "fallback": inventory(fallback)}
        atomic_json(self.journal, op)
        try:
            move(self.web, work / "archive")
            move(new, self.web)
            require(inventory(self.web) == expected, "installed content changed")
            if rid is None:
                require(hashlib.sha256(get(HOST, "/")).hexdigest() == expected["index.html"][1],
                        "legacy home mismatch")
                get(HOST, "/send-form.php", expected=(403, 503))
            else:
                self.probe(rid)
                if previous is None:
                    atomic_json(self.state / "legacy.json", {"tx": tx, "files": op["fallback"]})
                atomic_json(self.state / (rid + ".verified"), True)
            self.finish(rid)
        except Exception:
            self.recover()
            raise
        print("Verified", rid, "POST disabled until explicit enable")


def stage(root, web, action, bundle=None, rid=None, sha=None):
    journal = root / "stage.json"
    old, new = root / "old", root / "new"
    require(web.resolve() == web and web.parent.is_dir() and not web.is_symlink()
            and web.parent.stat().st_dev == root.stat().st_dev, "unsafe web root")
    state = json.loads(journal.read_text()) if journal.exists() else {"status": "idle"}
    if web.exists():
        require(web.is_dir() and all(static.regular(p, p.is_dir()) for p in web.rglob("*")),
                "unexpected web entry")
    def save(status):
        state["status"] = status
        atomic_json(journal, state)

    def move(src, dst):
        require(not dst.exists(), "occupied destination")
        src.rename(dst)
        sync_dir(root)
        sync_dir(web.parent)

    def challenge():
        paths = ["/", "/index.html", "/calculator/"]
        if state.get("next") == web.stat().st_ino:
            paths.extend(state["samples"])
        for path in paths:
            get(static.HOST, path, expected=401)

    if action == "install":
        require(not any(p.name.startswith(".") for p in web.rglob("*")),
                "panel-managed file in web root")
        require(state["status"] == "idle" and web.is_dir() and not old.exists()
                and not new.exists(), "pending installation")
        require(state.get("active", web.stat().st_ino) == web.stat().st_ino, "root replaced")
        record = static.verify(bundle, sha)
        require(record["release"] == rid, "wrong staging ID")
        challenge()
        capacity(root, sum(x[0] for x in record["files"].values()), 3 * len(record["files"]))
        state = {"release": rid, "sha": sha, "previous": web.stat().st_ino}
        state["samples"] = ["/" + next(n for n in record["files"] if n.endswith(ext))
                            for ext in (".js", ".css", ".jpg", ".woff2")
                            if any(n.endswith(ext) for n in record["files"])]
        save("copy")
        try:
            shutil.copytree(bundle / "public", new, symlinks=True, copy_function=shutil.copyfile)
            for directory, _, filenames in os.walk(new):
                Path(directory).chmod(0o755)
                for name in filenames:
                    path = Path(directory) / name
                    require(static.regular(path), "invalid file")
                    path.chmod(0o644)
            require(all(static.regular(p, p.is_dir()) for p in new.rglob("*"))
                    and inventory(new) == record["files"], "staging copy mismatch")
            state["next"] = new.stat().st_ino
            save("switch")
            move(web, old)
            move(new, web)
            challenge()
            save("pending")
        except Exception:
            stage(root, web, "recover")
            raise
    elif action == "accept":
        require(state["status"] == "pending" and state["release"] == rid
                and state["sha"] == sha and web.stat().st_ino == state["next"]
                and inventory(web) == static.verify(bundle, sha)["files"], "wrong acceptance")
        challenge()
        save("accepted")
        stage(root, web, "recover")
    elif state["status"] != "idle":
        if old.exists():
            require(old.stat().st_ino == state["previous"], "wrong backup")
            if web.exists():
                require(web.stat().st_ino == state["next"], "root replaced")
            if state["status"] == "accepted":
                require(web.is_dir(), "missing accepted root")
                shutil.rmtree(old)
            else:
                if web.exists():
                    move(web, new)
                move(old, web)
        require(web.stat().st_ino == state["next" if state["status"] == "accepted" else "previous"],
                "unexpected web root")
        if new.exists():
            shutil.rmtree(new)
        challenge()
        state["active"] = web.stat().st_ino
        save("idle")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=["production", "staging"])
    parser.add_argument("action")
    parser.add_argument("rid", nargs="?")
    parser.add_argument("sha", nargs="?")
    parser.add_argument("attempt", nargs="?")
    parser.add_argument("--quota-confirmed", action="store_true")
    parser.add_argument("--cache-confirmed", action="store_true")
    args = parser.parse_args()
    prod = args.target == "production"
    action, rid = args.action, args.rid
    actions = ("publish", "rollback", "enable") if prod else ("install", "accept")
    require(action in ("init", "recover", *actions), "wrong operation")
    if action in actions and not (prod and action == "rollback" and rid == "legacy"):
        require(RELEASE.fullmatch(rid or ""), "bad release")
    home = Path.home()
    root = home / ("glubina-prod" if prod else "glubina-staging")
    host = HOST if prod else static.HOST
    source = None
    if action in ("install", "accept", "publish"):
        require(re.fullmatch("[a-f0-9]{64}", args.sha or "") and
                re.fullmatch("[a-f0-9]{32}", args.attempt or ""), "bad upload arguments")
        source = home / "glubina-uploads" / args.target / args.attempt
        if prod:
            source /= "release.tar.gz"
        require(source.resolve(strict=True) == source and static.regular(source, not prod),
                "unsafe upload")
    if prod and action in actions:
        require(args.quota_confirmed, "confirm remaining account quota")
    if prod or action == "accept":
        phrase = " ".join(filter(None, [host, action, rid, args.sha]))
        require(sys.stdin.isatty() and input("Type " + phrase + " > ") == phrase, "cancelled")
    require(home.is_absolute() and home.resolve(strict=True) == home, "unsafe home")
    if action == "init" or (prod and action == "publish" and not root.exists()):
        if prod:
            web = home / "www" / HOST
            require(web.resolve(strict=True) == web and web.is_dir() and
                    (web / "index.html").is_file() and (web / "send-form.php").is_file()
                    and not (web / "release-id.txt").exists(), "unexpected web root")
            safe_tree(web)
        root.mkdir(mode=0o700)
        if not prod:
            web = home / "www" / host
            require(web.resolve(strict=True) == web and web.is_dir(), "unsafe web root")
            atomic_json(root / "stage.json", {"status": "idle", "active": web.stat().st_ino})
        if prod:
            HostPublisher(root).enroll()
        check_target(root, host, initialize=True, hosting=True)
        if action == "init":
            return
    with contextlib.ExitStack() as stack:
        fd = os.open(root, os.O_DIRECTORY | os.O_NOFOLLOW)
        stack.callback(os.close, fd)
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        require(os.fstat(fd).st_mode & 0o077 == 0, "unsafe root permissions")
        check_target(root, host, hosting=True)
        if not prod:
            require((root / "stage.json").is_file(), "missing stage journal")
            if action == "accept":
                audit_stage(source, rid, args.sha)
            return stage(root, home / "www" / static.HOST, action, source, rid, args.sha)
        pub = HostPublisher(root)
        pub.quota_confirmed = args.quota_confirmed
        pub.cache_confirmed = args.cache_confirmed
        with pub.locked():
            if action == "recover":
                pub.recover()
                print("Active:", pub.active() or "legacy", "verify POST gate before reopening")
                return
            require(not (pub.state / "probe.json").exists(), "run recover first")
            pub.active()
            if action == "enable":
                pub.private()
                require(pub.active() == rid, "wrong target")
                pub.probe(rid)
                return pub.gate(rid)
            if action == "publish":
                pub.import_file(source, rid, args.sha)
                pub.configure()
            pub.activate(None if rid == "legacy" else rid, rollback=action == "rollback")


if __name__ == "__main__":
    run(main)
