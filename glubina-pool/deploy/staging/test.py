"""Exercise a disposable Nginx vhost and browser on Docker loopback only."""
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile


HERE = Path(__file__).resolve().parent
NGINX = "glubina-staging-nginx:local"
PLAYWRIGHT = "mcr.microsoft.com/playwright:v1.65.2-noble"


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def exercise(bundle, checksum, temp):
    policy, web = temp / "policy", temp / "web"
    policy.mkdir(mode=0o755)
    run(sys.executable, "-B", HERE / "paths.py", bundle, checksum, policy / "paths.map")
    shutil.copytree(bundle / "public", web, copy_function=shutil.copyfile)
    # Real files outside the allowlist must not be readable, even after login.
    for name in (".htaccess", ".env", "private.css", "probe.php", "send-form.php",
                 "probe.cgi", "sample.phtml", "probe.php.jpg", "static.json"):
        with (web / name).open("xb") as file:
            file.write(b"synthetic forbidden fixture")
    password = secrets.token_hex(24).encode()
    hashed = run("openssl", "passwd", "-apr1", "-stdin", input=password, capture_output=True)
    (policy / "users").write_bytes(b"preview:" + hashed.stdout)
    run("openssl", "req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "1",
        "-subj", "/CN=test.glubina-pool.ru", "-addext", "subjectAltName=DNS:test.glubina-pool.ru",
        "-keyout", policy / "site.key", "-out", policy / "site.crt", stderr=subprocess.DEVNULL)
    for file in ("users", "paths.map", "site.crt"):
        (policy / file).chmod(0o644)
    policy.chmod(0o755)
    server = ["docker", "run", "--pull", "never", "--rm", "--network", "none",
              "--read-only", "--tmpfs", "/tmp", "-v", f"{web}:/srv/preview:ro",
              "-v", f"{policy}:/policy:ro", "-v", f"{HERE}/nginx.conf:/etc/nginx/nginx.conf:ro",
              "--entrypoint", "nginx"]
    run(*server, NGINX, "-t")
    container = run(*server, "-d", NGINX, "-g", "daemon off;", stdout=subprocess.PIPE).stdout.decode().strip()
    try:
        run("docker", "run", "--pull", "never", "--rm", "-i", "--network", "container:" + container,
            "--shm-size=512m", "-v", f"{bundle}/static.json:/input/static.json:ro",
            "-v", f"{policy}/site.crt:/input/site.crt:ro", "-v", f"{HERE}/test.mjs:/work/test.mjs:ro",
            "-v", f"{HERE.parents[1]}/node_modules:/work/node_modules:ro",
            PLAYWRIGHT, "node", "/work/test.mjs", input=password, timeout=100)
    finally:
        run("docker", "stop", container, stdout=subprocess.DEVNULL)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Usage: test.py STATIC_BUNDLE STATIC_MANIFEST_SHA256")
    with tempfile.TemporaryDirectory() as work:
        exercise(Path(sys.argv[1]).absolute(), sys.argv[2], Path(work))
