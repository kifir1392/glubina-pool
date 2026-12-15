"""Production acceptance. No lead submission. Exit 0 PASS, 1 FAIL, 2 BLOCKED."""
import argparse
import contextlib
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import ssl
import sys
from urllib.parse import quote

# Repository layout and the flat, trusted directory in the hosting account.
HERE = Path(__file__).resolve().parent
if __name__ == "__main__":
    sys.path.insert(0, str(HERE if (HERE / "regru.py").exists() else HERE.parent / "glubina-pool/deploy"))

import regru as r
from release import RELEASE, STATIC, atomic_json, digest, inventory, require, sync_dir

PHP = """<?php
header('Cache-Control: no-store');
if ($_SERVER['REQUEST_METHOD'] !== 'GET' ||
    !hash_equals('%s', hash('sha256', $_SERVER['HTTP_X_PROBE'] ?? ''))) {
    http_response_code(404); exit;
}
$settings = [PHP_VERSION, PHP_SAPI, ini_get('display_errors'), ini_get('display_startup_errors'),
    ini_get('log_errors'), ini_get('opcache.enable'), ini_get('opcache.validate_timestamps'),
    ini_get('opcache.revalidate_freq'), ini_get('realpath_cache_ttl')];
define('GLUBINA_PUBLICATION_PROBE', true);
$runtime = require __DIR__.'/send-form.php';
header('Content-Type: application/json');
echo json_encode([$runtime, trim(file_get_contents(__DIR__.'/release-id.txt')),
    hash_file('sha256', __DIR__.'/send-form.php'), $settings]);
"""


def request(path, token=None):
    with contextlib.closing(http.client.HTTPSConnection(
            r.HOST, timeout=15, context=ssl.create_default_context())) as conn:
        conn.request("GET", path, headers={"X-Probe": token} if token else {})
        response = conn.getresponse()
        headers = {key.lower(): response.getheader(key) for key in response.headers}
        limit = 8192 if token else 32 * 1024**2
        data = response.read(limit + 1)
        require(len(data) <= limit, "oversized response")
        return response.status, headers, data


def cleanup(pub):
    marker = pub.state / "probe.json"
    if not marker.exists() and (pub.state / "probe-private").is_file():
        (pub.state / "probe-private").unlink()
    if marker.exists():
        name, inode = json.loads(marker.read_bytes())
        require(re.fullmatch(r"probe-[0-9a-f]{48}\.php", name), "bad probe journal")
        for path in (pub.web / name, pub.state / "probe-private"):
            if path.exists():
                require(path.lstat().st_ino == inode and r.static.regular(path), "probe replaced")
                path.unlink()
                sync_dir(path.parent)
        marker.unlink()
        sync_dir(pub.state)


def php_settings(pub, rid, sha):
    name = "probe-" + secrets.token_hex(24) + ".php"
    token = secrets.token_hex(32)
    marker = pub.state / "probe.json"
    temp = pub.state / "probe-private"
    require(not marker.exists() and not (pub.web / name).exists(), "pending probe")
    with os.fdopen(os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as out:
        out.write((PHP % hashlib.sha256(token.encode()).hexdigest()).encode())
        out.flush()
        os.fsync(out.fileno())
    atomic_json(marker, [name, temp.stat().st_ino])
    try:
        r.move(temp, pub.web / name)
        status, headers, body = request("/" + name, token)
        require(status == 200 and "no-store" in headers.get("cache-control", "").lower()
                and headers.get("content-type", "").split(";")[0] == "application/json", "probe HTTP")
        runtime, release, actual, settings = json.loads(body)
        require(runtime == "shared-receipts-v1" and release == rid and actual == sha,
                "unexpected handler or release")
        require(isinstance(settings, list) and len(settings) == 9
                and all(isinstance(v, str) for v in settings), "invalid settings")
        version, sapi, display, startup, log, *cache = settings
        require(re.fullmatch(r"8\.3\.\d+", version) and sapi in ("cgi-fcgi", "fpm-fcgi")
                and display in ("", "0", "Off") and startup in ("", "0", "Off")
                and log in ("1", "On") and all(re.fullmatch("[0-9]*", v) for v in cache),
                "unsafe PHP settings")
        print("INFO PHP SAPI OPcache timestamps frequency realpath-TTL", version, sapi, *cache)
        return cache
    finally:
        cleanup(pub)


def static_manifest(path, checksum, rid, files, archive_sha):
    require(path.resolve(strict=True) == path and r.static.regular(path)
            and path.stat().st_size <= 8 * 1024**2 and digest(path) == checksum, "manifest SHA")
    data = json.loads(path.read_bytes())
    require(set(data) == {"host", "release", "sha256", "files"} and data["host"] == r.static.HOST
            and data["release"] == rid and data["sha256"] == archive_sha, "wrong static source")
    items = data["files"]
    require(isinstance(items, dict) and {"index.html", "calculator/index.html", "404.html"} <= items.keys()
            and any(n.startswith(STATIC) and n.endswith(".js") for n in items), "incomplete manifest")
    for name, value in items.items():
        require(r.static.allowed(name) and name in files and isinstance(value, list) and len(value) == 2
                and type(value[0]) is int and value[0] >= 0 and re.fullmatch("[0-9a-f]{64}", value[1])
                and (name.endswith(".html") or files[name] == value), "wrong file inventory")


def audit(pub, rid, files, *, php_probe=False, quota=False, cache_confirmed=False):
    results = []

    def record(name, ok):
        results.append(ok)
        print("BLOCKED" if ok is None else "PASS" if ok else "FAIL", name)

    try:
        fs = os.statvfs(pub.web)
        print("INFO filesystem available bytes/inodes", fs.f_bavail * fs.f_frsize, fs.f_favail)
        record("account-quota-confirmed", True if quota else None)
        status, headers, body = request("/")
        record("home", status == 200 and hashlib.sha256(body).hexdigest() == files["index.html"][1])
        record("nosniff", headers.get("x-content-type-options", "").lower() == "nosniff")
        record("html-cache", any(x in headers.get("cache-control", "").lower()
                                 for x in ("no-cache", "no-store")))
        status, headers, _ = request("/index.html?check=1")
        record("canonical-index", status == 301 and headers.get("location") in
               ("/?check=1", "https://" + r.HOST + "/?check=1"))
        status, _, body = request("/calculator/")
        record("calculator", status == 200 and hashlib.sha256(body).hexdigest()
               == files["calculator/index.html"][1])
        status, headers, _ = request("/send-form.php")
        record("handler-get", status == 405 and "no-store" in headers.get("cache-control", "").lower())
        for path in ("/tg-config.php", "/leads/leads.log", "/.htaccess", "/static.json",
                     "/config/telegram.json", "/logs/leads.log"):
            record("private " + path, request(path)[0] in (403, 404))
        status, _, body = request("/release-id.txt")
        record("release-marker", status == 200 and body == (rid + "\n").encode())
        # Production HTML differs from staging. Use the full, ID-bound manifest.
        actual = inventory(pub.web)
        record("live-files", all(actual.get(k) == v for k, v in inventory(pub.public(rid)).items()))
        for prefix in (STATIC, "kp/"):
            names = sorted(n for n in actual if n.startswith(prefix))
            if not names:
                record(prefix, None)
                continue
            sample = names[:2] + [n for n in names if n not in files][:1]
            for name in dict.fromkeys(sample):
                status, _, body = request("/" + quote(name.removesuffix("index.html") if name.endswith("/index.html") else name))
                record(prefix + " sample", status == 200 and
                       [len(body), hashlib.sha256(body).hexdigest()] == actual[name])
        if php_probe and False not in results:
            cache = php_settings(pub, rid, files["send-form.php"][1])
            record("handler-runtime-contract", True)
            # Runtime contract and file hash alone cannot prove OPcache freshness.
            record("opcode-cache", True if cache[0] in ("", "0") or cache_confirmed else None)
        else:
            record("php-effective", None)
    except (OSError, http.client.HTTPException):
        record("connection-or-filesystem", None)
    except (ValueError, KeyError, TypeError, IndexError, AttributeError):
        record("invalid-response-or-state", False)
    print("SUMMARY pass=%d fail=%d blocked=%d" %
          (results.count(True), results.count(False), results.count(None)))
    return 1 if False in results else 2 if None in results else 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("web_root", type=Path)
    parser.add_argument("--release")
    parser.add_argument("--static-json", type=Path)
    parser.add_argument("--static-sha")
    parser.add_argument("--quota-confirmed", action="store_true")
    parser.add_argument("--cache-confirmed", action="store_true")
    parser.add_argument("--php-probe", action="store_true")
    args = parser.parse_args()
    root = Path.home() / "glubina-prod"
    if not args.release or not root.is_dir():
        print("BLOCKED missing managed release")
        return 2
    try:
        require(args.web_root == Path.home() / "www" / r.HOST and RELEASE.fullmatch(args.release),
                "wrong target")
        fd = os.open(root, os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            r.check_target(root, r.HOST, hosting=True)
            require((root / "state/operation.json").is_file(), "missing journal")
            require(root.stat().st_mode & 0o077 == 0, "unsafe private root")
            pub = r.HostPublisher(root)
            require(pub.active() == args.release, "wrong release")
            files = pub.check(args.release)
            if args.static_json or args.static_sha:
                require(args.static_json and args.static_sha, "missing static parameters")
                static_manifest(args.static_json, args.static_sha, args.release, files,
                                json.loads((pub.state / (args.release + ".json")).read_bytes()))
            return audit(pub, args.release, files, php_probe=args.php_probe,
                         quota=args.quota_confirmed, cache_confirmed=args.cache_confirmed)
        finally:
            os.close(fd)
    except (OSError, ValueError, KeyError, TypeError, IndexError, AttributeError):
        print("FAIL invalid target, manifest or operation")
        return 1


if __name__ == "__main__":
    sys.exit(main())
