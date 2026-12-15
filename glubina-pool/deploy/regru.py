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


PHP = """<?php
header('Cache-Control: no-store');
if (!hash_equals('%s', hash('sha256', $_SERVER['HTTP_X_PROBE'] ?? ''))) {
    http_response_code(404); exit;
}
header('Content-Type: application/json');
echo json_encode([basename(dirname(__DIR__)), PHP_VERSION, PHP_SAPI,
    hash_file('sha256', __DIR__.'/send-form.php'),
    ini_get('display_errors'), ini_get('display_startup_errors'), ini_get('log_errors'),
    ini_get('opcache.enable'), ini_get('opcache.validate_timestamps'),
    ini_get('opcache.revalidate_freq'), ini_get('realpath_cache_ttl')]);
"""


def capacity(root, size, count):
    fs = os.statvfs(root)
    require(fs.f_bavail * fs.f_frsize >= size + count * fs.f_frsize + 8388608
            and fs.f_favail >= count + 32, "insufficient space or inodes")


class HostPublisher(Publisher):
    hosted = True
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

    def cleanup(self):
        marker = self.state / "probe.json"
        if marker.exists():
            rid, name = json.loads(marker.read_text())
            require(re.fullmatch(r"probe-[0-9a-f]{48}\.php", name), "bad probe journal")
            public = self.public(rid)
            public.chmod(0o755)
            try:
                (public / name).unlink(missing_ok=True)
                sync_dir(public)
            finally:
                public.chmod(0o555)
            marker.unlink()
            sync_dir(self.state)

    def recover(self):
        self.cleanup()
        for folder in self.state.glob("extract-*"):
            for directory, _, _ in os.walk(folder):
                Path(directory).chmod(0o700)
            shutil.rmtree(folder)
        for folder in self.incoming.iterdir():
            self.discard(folder.name)
        super().recover()

    def probe(self, rid, candidate=False):
        files = self.check(rid)
        public = self.public(rid)
        if candidate:
            subprocess.run([self.php, "-l", str(public / "send-form.php")],
                           check=True, stdout=subprocess.DEVNULL)
            return
        require(get(HOST, "/release-id.txt") == (rid + "\n").encode(), "wrong live release")
        for name in ("index.html", next(n for n in files if n.startswith(STATIC))):
            require(hashlib.sha256(get(HOST, "/" if name == "index.html" else "/" + name))
                    .hexdigest() == files[name][1], "wrong HTTPS bytes")
        name = "probe-" + secrets.token_hex(24) + ".php"
        token = secrets.token_hex(32)
        atomic_json(self.state / "probe.json", [rid, name])
        try:
            public.chmod(0o755)
            with (public / name).open("x") as output:
                output.write(PHP % hashlib.sha256(token.encode()).hexdigest())
            public.chmod(0o555)
            data = json.loads(get(HOST, "/" + name, token))
            require(len(data) == 11 and data[0] == rid and re.fullmatch(r"8\.3\.\d+", data[1])
                    and data[2] in ("cgi-fcgi", "fpm-fcgi")
                    and data[3] == files["send-form.php"][1]
                    and all(x in ("", "0", "Off") for x in data[4:6])
                    and data[6] in ("1", "On")
                    and all(re.fullmatch(r"[0-9]*", x) for x in data[7:]), "PHP probe failed")
            print("PHP, SAPI, OPcache, timestamps, frequency, realpath TTL", *data[1:3], *data[7:])
        finally:
            self.cleanup()

    def restore(self, operation):
        self.check(operation["previous"])
        self.retain_assets(operation["previous"])
        super().restore(operation)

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

    def first(self, rid):
        require(not self.journal.exists() and self.active() in (None, rid), "already initialized")
        self.probe(rid, candidate=True)
        self.retain_assets(rid)
        self.switch("current", rid)
        self.save({"target": rid, "previous": None}, "initial")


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
    args = parser.parse_args()
    prod = args.target == "production"
    action, rid = args.action, args.rid
    actions = ("first", "confirm", "publish", "rollback") if prod else ("install", "accept")
    require(action in ("init", "recover", *actions), "wrong operation")
    if action in actions:
        require(RELEASE.fullmatch(rid or ""), "bad release")
    home = Path.home()
    root = home / ("glubina-prod" if prod else "glubina-staging")
    host = HOST if prod else static.HOST
    source = None
    if action in ("install", "accept", "first", "publish"):
        require(re.fullmatch("[a-f0-9]{64}", args.sha or "") and
                re.fullmatch("[a-f0-9]{32}", args.attempt or ""), "bad upload arguments")
        source = home / "glubina-uploads" / args.target / args.attempt
        if prod:
            source /= "release.tar.gz"
        require(source.resolve(strict=True) == source and static.regular(source, not prod),
                "unsafe upload")
    if prod or action == "accept":
        phrase = " ".join(filter(None, [host, action, rid, args.sha]))
        require(sys.stdin.isatty() and input("Type " + phrase + " > ") == phrase, "cancelled")
    require(home.is_absolute() and home.resolve(strict=True) == home, "unsafe home")
    if action == "init":
        root.mkdir(mode=0o700)
        if not prod:
            web = home / "www" / host
            require(web.resolve(strict=True) == web and web.is_dir(), "unsafe web root")
            atomic_json(root / "stage.json", {"status": "idle", "active": web.stat().st_ino})
        check_target(root, host, initialize=True, hosting=True)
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
        with pub.locked():
            pub.recover()
            if action == "recover":
                return
            if action == "first":
                pub.import_file(source, rid, args.sha)
                return pub.first(rid)
            state = json.loads(pub.journal.read_text())
            if action == "confirm":
                require(state["status"] == "initial" and pub.active() == rid, "wrong initial target")
                pub.probe(rid)
                return pub.save(state, "verified")
            require(state["status"] in ("verified", "restored") and pub.active(), "unconfirmed site")
            pub.check(pub.active())
            if action == "publish":
                pub.import_file(source, rid, args.sha)
            pub.activate(rid, rollback=action == "rollback")


if __name__ == "__main__":
    run(main)
