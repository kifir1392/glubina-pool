"""Derive the closed preview from one verified CI artifact. Never deploy it."""
import argparse
import gzip
import hashlib
import json
import ntpath
import os
from pathlib import Path, PureWindowsPath
import re
import stat
import sys
import tarfile
import tempfile

from release import (RELEASE, SECRET_MARKER, ReleaseError, archive_path, digest,
                     inventory, require, verify_manifest)


HOST = "test.glubina-pool.ru"
MAX_SIZE = 256 * 1024**2
MAX_FILE = 32 * 1024**2
EXCLUDED = {
    "send-form.php", "campaigns.json", "robots.txt", "sitemap.xml",
    "9efe87851812b7262a3e1ecb261a9d37.txt",
}
BUILD_METADATA = re.compile(r"_next/static/[\w-]+/_(?:build|clientMiddleware|ssg)Manifest\.js", re.ASCII)
ASSET = re.compile(
    r"404(?:/index)?\.html|favicon\.(?:ico|svg)|apple-touch-icon\.png|og-image\.jpg"
    r"|fonts/golos-text/(?:OFL\.txt|(?:latin|cyrillic)(?:-ext)?\.woff2)"
    r"|content/(?:portfolio|reviews)/[a-z0-9_-]+/[0-9]+\.(?:jpg|jpeg|webp|png)"
    r"|_next/static/chunks/(?:turbopack-)?[a-z0-9_-]{13}\.(?:js|css)"
    r"|_next/static/media/favicon\.[a-z0-9_-]+\.ico"
)
ROUTE = re.compile(r"(?:blog(?:/[a-z0-9-]+)?|services/[a-z0-9-]+|calculator|privacy|_not-found)/")
PAGE = {"index.html", "index.txt", "__next._full.txt", "__next._index.txt", "__next._tree.txt"}


def allowed(name):
    if (ntpath.isreserved(name) if hasattr(ntpath, "isreserved") else
            any(PureWindowsPath(part).is_reserved() for part in name.split("/"))):
        return False
    if ASSET.fullmatch(name):
        return True
    # Next's route payloads are required for client navigation. No arbitrary .txt files.
    route = ROUTE.match(name)
    if not route:
        return name in PAGE or name == "__next.__PAGE__.txt"
    prefix = route.group()
    segment = "blog/$d$slug/" if prefix.startswith("blog/") and prefix != "blog/" else prefix
    tail = name[len(prefix):]
    # Linux CI uses dotted segment names. Windows exports can have nested paths.
    payload = "__next." + segment + "__PAGE__.txt"
    return tail in PAGE or tail in (payload, payload.replace("/", "."))


def copy_limited(source, target):
    remaining = MAX_SIZE
    with target.open("xb") as output:
        while chunk := source.read(1024**2):
            remaining -= len(chunk)
            require(remaining >= 0, "archive size limit exceeded")
            output.write(chunk)


GUARD = """<meta name="robots" content="noindex,nofollow"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; object-src 'none'; worker-src 'none'"><style>.contact-form>*{display:none!important}.contact-form::before{display:block;background:white;color:#1746ac;padding:1rem;font-weight:bold;content:"Тестовый стенд. Отправка заявок отключена."}</style><script>document.addEventListener("submit",function(e){e.preventDefault();e.stopImmediatePropagation()},true)</script>""".encode()


def transform(name, data):
    if not name.endswith(".html"):
        return data
    require(data.count(b"<head>") == 1, "unexpected HTML head")
    data = re.sub(rb'<meta name="robots"[^>]*>', b"", data)
    return data.replace(b"<head>", b"<head>" + GUARD, 1)


def select(tar, release, public):
    """Verify all bytes. With no destination, only validate the full release."""
    seen, actual, selected = set(), {}, {}
    manifest = b""
    source = {"name": tar} if isinstance(tar, Path) else {"fileobj": tar}
    with tarfile.open(mode="r:", **source) as archive:
        for member in archive:
            path = archive_path(member, seen)
            require(member.type in (tarfile.REGTYPE, tarfile.AREGTYPE) and not member.issparse()
                    and not member.linkname and 0 <= member.size <= MAX_FILE
                    and len(seen) < 10000, "unsupported entry or size")
            seen.add(member.name)
            with archive.extractfile(member) as stream:
                data = stream.read()
            require(len(data) == member.size, "incomplete entry")
            if member.name == "manifest.json":
                manifest = data
                continue
            name = path.relative_to("public").as_posix()
            require(not SECRET_MARKER.search(data), "private credential marker")
            actual[name] = [len(data), hashlib.sha256(data).hexdigest()]
            if name in EXCLUDED or BUILD_METADATA.fullmatch(name):
                continue
            require(allowed(name), "unexpected static path")
            require(not re.search(rb"<\?(?:php|=)", data, re.I), "embedded PHP")
            # The shared application chunk contains a dormant production-only loader.
            # Runtime behavior is independently exercised by test-static-browser.mjs.
            if b"mc.yandex." in data:
                require(name.endswith(".js") and
                        re.search(rb'("https://glubina-pool\.ru"===location\.origin|'
                                  rb'location\.origin==="https://glubina-pool\.ru")', data),
                        "unexpected analytics loader")
            data = transform(name, data)
            if public is not None:
                target = public / name
                target.parent.mkdir(parents=True, exist_ok=True)
                with target.open("xb") as output:
                    output.write(data)
            selected[name] = [len(data), hashlib.sha256(data).hexdigest()]
    verify_manifest(manifest, release, actual)
    require(any(name.endswith(".js") for name in selected), "missing application chunks")
    return selected


def regular(path, directory=False):
    info = path.lstat()
    if getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        return False
    if directory:
        return stat.S_ISDIR(info.st_mode)
    return stat.S_ISREG(info.st_mode) and info.st_nlink == 1


def verify(bundle, expected):
    require(regular(bundle, directory=True), "invalid bundle")
    public = bundle / "public"
    index = bundle / "static.json"
    require(set(bundle.iterdir()) == {public, index} and regular(public, directory=True)
            and regular(index) and index.stat().st_size <= 8 * 1024**2, "static manifest mismatch")
    raw = index.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == expected, "static manifest mismatch")
    record = json.loads(raw)
    require(set(record) == {"host", "release", "sha256", "files"} and record["host"] == HOST,
            "wrong target or artifact type")
    require(RELEASE.fullmatch(record["release"]) and re.fullmatch("[0-9a-f]{64}", record["sha256"])
            and isinstance(record["files"], dict)
            and {"index.html", "404.html", "calculator/index.html"} <= record["files"].keys()
            and any(name.endswith(".js") for name in record["files"])
            and all(allowed(name) for name in record["files"]), "invalid static inventory")
    directories = {parent for name in record["files"] for parent in (public / name).parents}
    for path in public.rglob("*"):
        require((path in directories and regular(path, directory=True)) or
                (regular(path) and allowed(path.relative_to(public).as_posix())), "unsafe static entry")
    require(inventory(public) == record["files"], "static inventory mismatch")
    for name in record["files"]:
        if name.endswith(".html"):
            require(b"<head>" + GUARD in (public / name).read_bytes(), "missing staging guard")
    return record


def build(artifact, output, release, expected):
    require(RELEASE.fullmatch(release) and re.fullmatch("[0-9a-f]{64}", expected), "invalid CI values")
    archive = artifact / "release.tar.gz"
    job = artifact / "job.json"
    require(all(regular(p) for p in (archive, job)), "invalid CI files")
    require(json.loads(job.read_bytes()) == {"release": release, "sha256": expected}, "CI job mismatch")
    require(not os.path.lexists(output), "output must be new")
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        work = Path(temp)
        snapshot, tar = work / "source.gz", work / "source.tar"
        with archive.open("rb") as stream:
            copy_limited(stream, snapshot)
        require(digest(snapshot) == expected, "archive SHA-256 mismatch")
        with gzip.open(snapshot) as stream:
            copy_limited(stream, tar)
        bundle = work / "bundle"
        public = bundle / "public"
        public.mkdir(parents=True)
        files = select(tar, release, public)
        index = bundle / "static.json"
        record = {"release": release, "sha256": expected, "host": HOST, "files": files}
        index.write_bytes(json.dumps(record, sort_keys=True, separators=(",", ":")).encode())
        checksum = digest(index)
        verify(bundle, checksum)
        bundle.rename(output)
    return checksum


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    create = commands.add_parser("build")
    create.add_argument("artifact", type=Path)
    create.add_argument("output", type=Path)
    create.add_argument("release")
    create.add_argument("sha256")
    check = commands.add_parser("verify")
    check.add_argument("output", type=Path)
    check.add_argument("checksum")
    args = parser.parse_args()
    if args.action == "build":
        print(build(args.artifact, args.output, args.release, args.sha256))
    else:
        verify(args.output, args.checksum)


if __name__ == "__main__":
    try:
        main()
    except ReleaseError as error:
        sys.exit(f"Static bundle rejected: {error}")
    except (OSError, EOFError, ValueError, KeyError, TypeError, tarfile.TarError):
        sys.exit("Static bundle rejected: invalid input or filesystem error")
