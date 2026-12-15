"""Build and activate static releases on an isolated Linux target."""
import argparse
import contextlib
import gzip
import hashlib
import http.client
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import ssl
import stat
import subprocess
import sys
import tarfile
import tempfile

SITE = Path("/site")
UPLOADER = 10001
RELEASE = re.compile(r"[0-9a-f]{7,40}-[0-9a-f]{64}")
ATTEMPT = re.compile(r"[a-zA-Z0-9_-]{1,80}")
REQUIRED = {"index.html", "404.html", "calculator/index.html", "send-form.php"}
STATIC = "_next/static/"
PRIVATE_DIRS = {"private", "secret", "secrets", "config", "logs", "leads"}
PRIVATE_STEMS = {"tg-config", "telegram", "publish-config", "ftps-config"}
PRIVATE_SUFFIXES = {".pem", ".key", ".p12", ".pfx", ".log", ".phtml", ".phar"}
SECRET_MARKER = re.compile(rb"(?<![0-9])[0-9]{5,20}:[A-Za-z0-9_-]{25,100}|"
                           rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----")
CANARY = re.compile(r'''(?:src|href)=["'](/_next/static/[^"'?]+)["']''')


class ReleaseError(ValueError):
    """Fixed diagnostic suitable for reporting to the release operator."""


def require(condition, message):
    if not condition:
        raise ReleaseError(message)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def inventory(root):
    return {path.relative_to(root).as_posix(): [path.stat().st_size, digest(path)]
            for path in sorted(root.rglob("*")) if path.is_file()}


def public_path(path):
    parts = [part.lower() for part in path.parts]
    return (not any(part.startswith(".") or part in PRIVATE_DIRS for part in parts)
            and PurePosixPath(parts[-1]).stem not in PRIVATE_STEMS
            and path.suffix.lower() not in PRIVATE_SUFFIXES
            and (path.as_posix() == "send-form.php" or
                 not re.fullmatch(r"\.php[0-9]*", path.suffix.lower())))


def archive_path(member, files):
    name = member.name
    path = PurePosixPath(name)
    require(member.isfile() and path.as_posix() == name and not path.is_absolute()
            and ".." not in path.parts and "\\" not in name
            and all(part and not part.startswith(".") and
                    not any(ord(char) < 32 or ord(char) == 127 for char in part)
                    for part in path.parts)
            and (name == "manifest.json" or
                 (len(path.parts) > 1 and path.parts[0] == "public"))
            and name not in files, "unsupported or duplicate archive entry")
    require(name == "manifest.json" or public_path(PurePosixPath(*path.parts[1:])),
            "archive contains a private or executable path")
    return path


def verify_manifest(manifest, release, actual):
    require(release.endswith("-" + hashlib.sha256(manifest).hexdigest()),
            "manifest does not match release ID")
    canonical = json.dumps(actual, sort_keys=True, separators=(",", ":")).encode()
    require(manifest == canonical and REQUIRED <= actual.keys()
            and "release-id.txt" not in actual
            and any(name.startswith(STATIC) for name in actual),
            "manifest, required files or static assets mismatch")


def reject_secret_markers(path):
    with path.open("rb") as stream:
        tail = b""
        while chunk := stream.read(1024**2):
            data = tail + chunk
            require(not SECRET_MARKER.search(data), "public file contains a private credential marker")
            tail = data[-128:]


def build(export, handler, commit, output):
    require(re.fullmatch(r"[0-9a-f]{7,40}", commit), "invalid commit")
    require(export.is_dir() and not export.is_symlink() and handler.name == "send-form.php"
            and handler.is_file() and not handler.is_symlink(), "invalid export or handler")
    with tempfile.TemporaryDirectory() as work:
        root = Path(work)
        public = root / "public"
        for source in sorted(export.rglob("*")):
            require(not source.is_symlink() and (source.is_file() or source.is_dir()),
                    "export contains unsupported file type")
            relative = source.relative_to(export)
            if relative.as_posix() == ".htaccess":
                continue
            require(public_path(relative) and relative.as_posix() != "send-form.php",
                    "export contains a private or executable path")
            if source.is_file():
                target = public / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(source, target)
        shutil.copyfile(handler, public / "send-form.php")
        for path in public.rglob("*"):
            if path.is_file():
                reject_secret_markers(path)
        files = inventory(public)
        require(REQUIRED <= files.keys(), "required pages missing")
        manifest = json.dumps(files, sort_keys=True, separators=(",", ":")).encode()
        release = f"{commit}-{hashlib.sha256(manifest).hexdigest()}"
        with output.open("xb") as target, gzip.GzipFile(
            filename="", fileobj=target, mode="wb", mtime=0
        ) as compressed, tarfile.open(fileobj=compressed, mode="w") as archive:
            entry = tarfile.TarInfo("manifest.json")
            entry.size = len(manifest)
            archive.addfile(entry, io.BytesIO(manifest))
            for name, (size, _) in files.items():
                entry = tarfile.TarInfo("public/" + name)
                entry.size = size
                with (public / name).open("rb") as stream:
                    archive.addfile(entry, stream)
    return {"release": release, "sha256": digest(output)}


def sync_dir(directory):
    fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def atomic_json(path, data):
    temporary = path.with_suffix(".tmp")
    with temporary.open("w") as stream:
        json.dump(data, stream)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temporary, path)
    sync_dir(path.parent)


class Publisher:
    php = "php"
    hosted = False

    def __init__(self, root=SITE):
        self.root = root
        self.state = root / "state"
        self.incoming = root / "incoming"
        self.releases = root / "releases"
        self.assets = root / "assets"
        self.journal = self.state / "operation.json"
        root.mkdir(exist_ok=True)
        self.state.mkdir(mode=0o700, exist_ok=True)
        self.releases.mkdir(exist_ok=True)
        self.assets.mkdir(exist_ok=True)
        self.incoming.mkdir(mode=0o770, exist_ok=True)
        if self.hosted:
            self.incoming.chmod(0o700)
            return
        os.chown(self.incoming, 0, UPLOADER)
        self.incoming.chmod(0o770)

    @contextlib.contextmanager
    def locked(self):
        import fcntl

        with (self.state / "lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            yield

    def receive(self, attempt, stream):
        require(ATTEMPT.fullmatch(attempt), "invalid attempt")
        directory = self.incoming / attempt
        directory.mkdir(mode=0o700)
        with self.attempt_fd(attempt, exclusive=True):
            with (directory / "archive.tar.gz").open("xb") as target:
                while chunk := stream.read(1024**2):
                    capacity = os.statvfs(self.root)
                    require(capacity.f_bavail * capacity.f_frsize >= len(chunk) + 8 * 1024**2,
                            "insufficient space to receive archive")
                    target.write(chunk)
                target.flush()
                os.fsync(target.fileno())
            atomic_json(directory / "complete", True)
            sync_dir(self.incoming)

    @contextlib.contextmanager
    def attempt_fd(self, attempt, exclusive=False):
        import fcntl

        require(ATTEMPT.fullmatch(attempt), "invalid attempt")
        fd = os.open(self.incoming / attempt, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            mode = fcntl.LOCK_EX if exclusive else fcntl.LOCK_SH
            fcntl.flock(fd, mode | fcntl.LOCK_NB)
            require(os.fstat(fd).st_nlink != 0, "attempt already discarded")
            yield fd
        finally:
            os.close(fd)

    def discard(self, attempt):
        with self.attempt_fd(attempt, exclusive=True):
            shutil.rmtree(self.incoming / attempt)
            sync_dir(self.incoming)

    def snapshot(self, attempt, destination):
        with self.attempt_fd(attempt) as directory:
            try:
                marker = os.stat("complete", dir_fd=directory, follow_symlinks=False)
            except FileNotFoundError:
                raise ReleaseError("incomplete upload") from None
            require(stat.S_ISREG(marker.st_mode), "invalid upload marker")
            flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
            with os.fdopen(os.open("archive.tar.gz", flags, dir_fd=directory), "rb") as source:
                info = os.fstat(source.fileno())
                filesystem = os.statvfs(self.root)
                require(stat.S_ISREG(info.st_mode), "upload is not a regular file")
                require(filesystem.f_bavail * filesystem.f_frsize >= info.st_size + 8 * 1024**2,
                        "insufficient space for archive snapshot")
                remaining = info.st_size
                with destination.open("xb") as target:
                    while remaining:
                        chunk = source.read(min(remaining, 1024**2))
                        require(chunk, "archive shrank during snapshot")
                        target.write(chunk)
                        remaining -= len(chunk)
                    require(not source.read(1), "archive grew during snapshot")

    def public(self, release):
        require(RELEASE.fullmatch(release or ""), "invalid release ID")
        return self.releases / release / "public"

    def active(self):
        try:
            target = os.readlink(self.root / "current")
        except FileNotFoundError:
            return None
        release = PurePosixPath(target).parent.name
        require(target == self.public(release).relative_to(self.root).as_posix(),
                "unexpected current target")
        return release

    def switch(self, link, release):
        path = self.root / link
        temporary = path.with_suffix(".new")
        temporary.unlink(missing_ok=True)
        if release is None:
            path.unlink(missing_ok=True)
        else:
            temporary.symlink_to(self.public(release).relative_to(self.root))
            os.replace(temporary, path)
        sync_dir(self.root)

    def write_managed(self, public, release):
        (public / "release-id.txt").write_text(release + "\n")

    def verify_archive(self, attempt, release, expected):
        self.public(release)
        require(ATTEMPT.fullmatch(attempt) and re.fullmatch(r"[0-9a-f]{64}", expected),
                "invalid attempt or archive digest")
        with tempfile.TemporaryDirectory(dir=self.state, prefix="extract-") as work:
            snapshot = Path(work) / "archive"
            self.snapshot(attempt, snapshot)
            require(digest(snapshot) == expected, "archive SHA-256 mismatch")
            record = self.state / (release + ".json")
            if record.exists():
                require(json.loads(record.read_text()) == expected, "release ID collision")
                if self.public(release).is_dir():
                    return
            candidate = Path(work) / "candidate"
            public = candidate / "public"
            public.mkdir(parents=True)
            with tarfile.open(snapshot, "r:gz") as archive:
                files = set()
                available = os.statvfs(self.root)
                remaining_bytes = available.f_bavail * available.f_frsize - 8 * 1024**2
                remaining_inodes = available.f_favail - 32
                for member in archive:
                    path = archive_path(member, files)
                    name = member.name
                    files.add(name)
                    remaining_bytes -= 2 * (member.size + available.f_frsize)
                    remaining_inodes -= 2 * len(path.parts)
                    require(remaining_bytes >= 0 and remaining_inodes >= 0,
                            "insufficient free blocks or inodes")
                    if name == "manifest.json":
                        require(member.size <= 8 * 1024**2, "oversized manifest")
                    destination = candidate / path
                    destination.parent.mkdir(exist_ok=True, parents=True)
                    with archive.extractfile(member) as content, destination.open("xb") as output:
                        shutil.copyfileobj(content, output)
                    if name != "manifest.json":
                        reject_secret_markers(destination)
            manifest = (candidate / "manifest.json").read_bytes()
            verify_manifest(manifest, release, inventory(public))
            lint = subprocess.run([self.php, "-l", str(public / "send-form.php")],
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            require(lint.returncode == 0, "PHP handler syntax check failed")
            self.write_managed(public, release)
            for directory, _, filenames in os.walk(candidate, topdown=False):
                for name in filenames:
                    path = Path(directory) / name
                    path.chmod(0o444)
                    with path.open("rb") as stream:
                        os.fsync(stream.fileno())
                Path(directory).chmod(0o555)
                sync_dir(directory)
            # Reserve the ID before moving the validated directory. The same bytes
            # can finish an interrupted installation; a different archive cannot.
            atomic_json(record, expected)
            # Moving a directory across parents updates .. and needs write access.
            if self.hosted:
                candidate.chmod(0o755)
            os.rename(candidate, self.public(release).parent)
            if self.hosted:
                self.public(release).parent.chmod(0o555)
            sync_dir(self.releases)

    def retain_assets(self, release):
        source = self.public(release) / STATIC
        for path in sorted(source.rglob("*")):
            if not path.is_file():
                continue
            target = self.assets / path.relative_to(source)
            target.parent.mkdir(parents=True, exist_ok=True)
            try:
                os.link(path, target)
                sync_dir(target.parent)
            except FileExistsError:
                require(digest(path) == digest(target), "cached asset name collision")

    def probe(self, release, candidate=False):
        if candidate:
            connection = http.client.HTTPConnection("apache", 8081, timeout=5)
        else:
            # The disposable lab certificate is self-signed, on an isolated network.
            connection = http.client.HTTPSConnection(
                "apache", 8443, timeout=5, context=ssl.create_default_context(cafile="/trust/lab.crt"))

        def get(path, status=200):
            connection.request("GET", path)
            response = connection.getresponse()
            body = response.read()
            require(response.status == status, f"HTTP probe returned {response.status}, expected {status}")
            return body, response.headers

        try:
            marker, _ = get("/release-id.txt")
            require(marker.decode().strip() == release, "unexpected HTTP release")
            home, _ = get("/")
            get("/calculator/")
            paths = set(CANARY.findall(home.decode()))
            require(paths, "homepage references no Next.js static assets")
            for path in sorted(paths):
                body, _ = get(path)
                require(hashlib.sha256(body).hexdigest() ==
                        digest(self.public(release) / path.lstrip("/")), "asset digest mismatch")
            _, headers = get("/send-form.php", 405)
            require(headers.get("X-Lab-PHP", "").startswith("8.3.") and
                    headers.get("X-Lab-Release") == release, "FastCGI release or PHP version mismatch")
            print(f"HTTP {release}, PHP {headers['X-Lab-PHP']}", flush=True)
        finally:
            connection.close()

    def save(self, operation, status):
        if status == "verified":
            atomic_json(self.state / (operation["target"] + ".verified"), True)
        atomic_json(self.journal, {**operation, "status": status, "actual": self.active()})

    def restore(self, operation):
        self.save(operation, "restoring")
        try:
            self.switch("current", operation["previous"])
            if operation["previous"]:
                self.probe(operation["previous"])
            require(self.active() == operation["previous"], "rollback target mismatch")
        except Exception:
            self.save(operation, "blocked")
            raise
        self.save(operation, "restored")

    def recover(self):
        if (self.root / "candidate").is_symlink():
            self.switch("candidate", None)
        if not self.journal.exists():
            return
        operation = json.loads(self.journal.read_text())
        status = operation["status"]
        require(status != "blocked", "rollback failed; further switches blocked")
        active = self.active()
        require(active in (operation["previous"], operation["target"]) and
                (status in {"prepared", "restoring"} or active == operation["actual"]),
                "current disagrees with journal")
        if status == "restoring":
            self.restore(operation)
        if status == "prepared":
            if active != operation["target"]:
                self.save(operation, "restored")
                return
            try:
                self.probe(active)
            except Exception:
                self.restore(operation)
            else:
                self.save(operation, "verified")

    def activate(self, release, rollback=False):
        target = self.public(release)
        previous = self.active()
        if previous == release:
            self.probe(release)
            return
        if rollback:
            require((self.state / (release + ".verified")).is_file(), "unverified rollback target")
        require(target.is_dir(), "unknown release")
        self.switch("candidate", release)
        try:
            self.probe(release, candidate=True)
            self.retain_assets(release)
        finally:
            self.switch("candidate", None)
        operation = {"previous": previous, "target": release}
        self.save(operation, "prepared")
        try:
            self.switch("current", release)
            self.probe(release)
        except Exception:
            if self.active() == previous:
                self.save(operation, "restored")
            else:
                self.restore(operation)
            raise
        self.save(operation, "verified")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    pack = commands.add_parser("build")
    pack.add_argument("export", type=Path)
    pack.add_argument("handler", type=Path)
    pack.add_argument("commit")
    pack.add_argument("output", type=Path)
    commands.add_parser("receive").add_argument("attempt")
    publish = commands.add_parser("publish")
    publish.add_argument("attempt")
    publish.add_argument("release")
    publish.add_argument("sha256")
    commands.add_parser("rollback").add_argument("release")
    commands.add_parser("recover")
    commands.add_parser("discard-attempt").add_argument("attempt")
    options = parser.parse_args()
    if options.command == "build":
        print(json.dumps(build(options.export, options.handler, options.commit, options.output)))
        return
    publisher = Publisher()
    if options.command == "receive":
        os.setgroups([])
        os.setgid(UPLOADER)
        os.setuid(UPLOADER)
        publisher.receive(options.attempt, sys.stdin.buffer)
        return
    with publisher.locked():
        publisher.recover()
        if options.command == "publish":
            publisher.verify_archive(options.attempt, options.release, options.sha256)
            publisher.activate(options.release)
        if options.command == "rollback":
            publisher.activate(options.release, rollback=True)
        if options.command == "discard-attempt":
            publisher.discard(options.attempt)


if __name__ == "__main__":
    try:
        main()
    except BlockingIOError:
        sys.exit("Release operation failed: Resource temporarily unavailable (release or upload lock)")
    except OSError as error:
        sys.exit(f"Release operation failed: filesystem or transport I/O error ({error.errno})")
    except ReleaseError as error:
        sys.exit(f"Release operation failed: {error}")
    except (ValueError, tarfile.TarError):
        sys.exit("Release operation failed: invalid data or archive")
    except Exception:
        sys.exit("Release operation failed: unexpected error")
