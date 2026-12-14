"""Operator-only REG.RU diagnostics. No network unless --web is selected."""

import base64
import fcntl
import getpass
import hashlib
import http.client
import json
import os
from pathlib import Path
import pwd
import secrets
import signal
import stat
import sys
import warnings


HOST = "test.glubina-pool.ru"
PROD = "glubina-pool.ru"
failed = blocked = False


def report(label, result):
    global failed, blocked
    failed |= result is False
    blocked |= result is None
    print("BLOCKED" if result is None else "PASS" if result else "FAIL", label, flush=True)


def roots():
    home = Path(pwd.getpwuid(os.geteuid()).pw_dir)
    test, prod = home / "www" / HOST, home / "www" / PROD
    if (os.geteuid() == 0 or home == Path("/") or not home.is_absolute()
            or home != Path.home() or Path.cwd() != home or home.stat().st_uid != os.geteuid()
            or Path(__file__).absolute().parent != home or Path(__file__).is_symlink()):
        raise ValueError
    for path in (home, home / "www", test, prod):
        if not path.is_dir() or path.resolve(strict=True) != path:
            raise ValueError
    if len({(p.stat().st_dev, p.stat().st_ino) for p in (home, home / "www", test, prod)}) != 4:
        raise ValueError
    for name in ("probe.php", "probe.css", "index.html", ".htaccess"):
        marker = test / name
        if marker.is_symlink() or not marker.is_file():
            raise ValueError
    return home, test, prod


class Owned:
    """Track only newly created names. Never recurse or follow a replaced parent."""

    def __init__(self):
        self.items = {}

    def record(self, path):
        self.items[path] = path.lstat()
        return path

    def mkdir(self, path):
        path.mkdir(mode=0o700)
        return self.record(path)

    def write(self, path, data):
        with path.open("xb") as file:
            self.items[path] = os.fstat(file.fileno())
            file.write(data)
        return path

    def cleanup(self):
        ok = True
        for path, saved in reversed(self.items.items()):
            try:
                if (path.parent.resolve(strict=True) != path.parent
                        or not os.path.samestat(saved, path.lstat())):
                    ok = False
                elif stat.S_ISDIR(saved.st_mode):
                    path.rmdir()
                else:
                    path.unlink()
            except OSError:
                ok = False
        report("cleanup", ok)


def filesystem(own, root):
    for name in ("incoming", "releases", "shared", "shared/config", "shared/logs", "state"):
        own.mkdir(root / name)
    marker = secrets.token_bytes(32)
    private = own.write(root / "shared/config/check.css", marker)
    own.write(root / "shared/logs/check.txt", b"synthetic")
    report("shell-private-rw", private.read_bytes() == marker)
    print("INFO workspace", root.name, flush=True)
    lock = own.write(root / "state/lock", b"")
    with lock.open("rb") as first, lock.open("rb") as other:
        fcntl.flock(first, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            fcntl.flock(other, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            report("flock-contention", True)
        else:
            report("flock-contention", False)
    for version in ("a", "b"):
        directory = own.mkdir(root / "releases" / version)
        public = own.mkdir(directory / "public")
        source = own.write(root / "incoming" / version, version.encode())
        own.write(public / "asset", source.read_bytes())
    try:
        target = root / "state/asset"
        target.hardlink_to(public / "asset")
        own.record(target)
        report("hardlinks", target.samefile(public / "asset"))
    except OSError:
        report("hardlinks", False)
    current = root / "current"
    try:
        for version in ("a", "b", "a"):
            link = root / "next"
            link.symlink_to("releases/" + version + "/public")
            own.record(link)
            os.replace(link, current)
            own.items[current] = own.items.pop(link)
            if hashlib.sha256((current / "asset").read_bytes()).digest() != hashlib.sha256(version.encode()).digest():
                raise ValueError
        report("symlink-replace-sha256-A-B-A", True)
    except (OSError, ValueError):
        report("symlink-replace-sha256-A-B-A", False)
    return private


def get(path, auth=None, nonce=None):
    conn = http.client.HTTPSConnection(HOST, timeout=7)
    try:
        headers = {"Authorization": auth} if auth else {}
        if nonce:
            headers["X-Check"] = nonce
        conn.request("GET", path, headers=headers)
        response = conn.getresponse()
        return response.status, response.getheader("WWW-Authenticate", ""), response.read(2048)
    finally:
        conn.close()


PHP = r"""<?php
@ini_set('display_errors', '0');
header('Cache-Control: no-store');
header('Content-Type: application/json');
if (($_SERVER['HTTP_X_CHECK'] ?? '') !== 'NONCE' || basename(__DIR__) !== 'test.glubina-pool.ru') {
    http_response_code(404);
    exit;
}
$home = dirname(__DIR__, 2);
$root = $home . '/RUN_NAME';
$prod = $home . '/www/glubina-pool.ru';
$config = $root . '/shared/config/check.css';
$uid = function_exists('posix_geteuid') ? posix_geteuid() : null;
$checks = [
  'fastcgi83' => in_array(PHP_SAPI, ['cgi-fcgi','fpm-fcgi'], true) && PHP_MAJOR_VERSION===8 && PHP_MINOR_VERSION===3,
  'different-shell-uid' => $uid === null ? null : $uid !== SHELL_UID,
  'different-production-owner' => $uid === null ? null : $uid !== PROD_UID,
  'basedir-set' => (bool)ini_get('open_basedir'),
  'disabled-functions-set' => (bool)ini_get('disable_functions'),
  'flock-available' => function_exists('flock'),
  'production-dir-denied' => !@is_readable($prod) && !@is_writable($prod) && !@is_executable($prod),
  'private-read' => @hash_file('sha256', $config) === 'DIGEST',
  'config-readonly' => @is_readable($config) && !@is_writable($config) && !@is_writable(dirname($config)),
  'logs-writable' => @is_writable($root . '/shared/logs'),
  'state-denied' => !@is_readable($root . '/state/lock') && !@is_writable($root . '/state'),
  'incoming-denied' => !@is_readable($root . '/incoming') && !@is_writable($root . '/incoming'),
  'release-readonly' => @is_readable($root . '/current/asset') && !@is_writable($root . '/current/asset')
];
echo json_encode(['run'=>'RUN_NAME','uid'=>$uid,'checks'=>$checks]);
"""


def web(own, test, prod, root, private):
    # Guard the new PHP file before creation. Never follow redirects or print responses.
    code, challenge, _ = get("/probe.php")
    if code != 401 or not challenge.lower().startswith("basic "):
        report("basic-auth-guard", False)
        return
    if not sys.stdin.isatty():
        report("interactive-terminal", None)
        return
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        user = getpass.getpass("Staging HTTP user: ")
        password = getpass.getpass("Staging HTTP password: ")
    if not user or ":" in user or not password:
        raise ValueError
    auth = "Basic " + base64.b64encode(f"{user}:{password}".encode()).decode()
    if get("/probe.php", auth)[0] != 200:
        report("staging-login", None)
        return
    if roots()[1] != test:
        raise ValueError
    nonce = secrets.token_hex(16)
    php = PHP.replace("NONCE", nonce).replace("RUN_NAME", root.name).replace("SHELL_UID", str(os.geteuid()))
    php = php.replace("PROD_UID", str(prod.stat().st_uid))
    php = php.replace("DIGEST", hashlib.sha256(private.read_bytes()).hexdigest())
    probe = own.write(test / (root.name + ".php"), php.encode())
    probe.chmod(0o644)
    url = "/" + probe.name
    if get(url)[0] != 401:
        report("probe-auth-guard", False)
        return
    code, _, body = get(url, auth, nonce)
    if code != 200:
        report("fastcgi-response", None)
        return
    result = json.loads(body)
    if result["run"] != root.name:
        raise ValueError
    uid = result["uid"]
    if type(uid) is int and 0 <= uid < 2**32:
        print("PASS fastcgi-euid", uid)
    else:
        report("fastcgi-euid", None)
    for key in ("fastcgi83", "different-shell-uid", "different-production-owner",
                "basedir-set", "disabled-functions-set", "flock-available",
                "production-dir-denied", "private-read", "config-readonly",
                "logs-writable", "state-denied", "incoming-denied", "release-readonly"):
        value = result["checks"][key]
        if type(value) not in (bool, type(None)):
            raise ValueError
        if key in ("basedir-set", "disabled-functions-set") and value is not None:
            print("PASS", key, "yes" if value else "no")
        else:
            report(key, value)
    for path in ("/" + root.name + "/shared/config/check.css", "/shared/config/check.css"):
        code = get(path, auth)[0]
        report("private-url-" + ("run" if root.name in path else "shared"),
               True if code in (403, 404) else False if code == 200 else None)


def main():
    if sys.argv[1:] not in (["--fs"], ["--web"]):
        print("BLOCKED choose --fs or --web")
        return 2
    os.umask(0o077)
    own = Owned()
    stage = "directory-guard"
    try:
        home, test, prod = roots()
        report(stage, True)
        stage = "private-workspace"
        root = own.mkdir(home / ("glubina-check-" + secrets.token_hex(12)))
        stage = "filesystem"
        private = filesystem(own, root)
        if sys.argv[1] == "--web":
            stage = "web"
            web(own, test, prod, root, private)
        else:
            report("web-not-requested", None)
    except (Exception, KeyboardInterrupt):
        report(stage, None)
    finally:
        own.cleanup()
    return 1 if failed else 2 if blocked else 0


if __name__ == "__main__":
    def stop(signum, frame):
        raise KeyboardInterrupt

    for sig in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, stop)
    sys.exit(main())
