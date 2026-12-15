"""Guard the existing full-release publisher in the local Docker lab."""
import argparse
import hashlib
import io
import subprocess
import sys
import uuid
import zlib

from delivery_guard import check_target, run
from release import Publisher, RELEASE, SITE, require
from static_bundle import MAX_SIZE, select


HOST = "glubina-pool.ru"


def preflight(source, release, expected):
    data = source.read(MAX_SIZE + 1)
    require(len(data) <= MAX_SIZE and hashlib.sha256(data).hexdigest() == expected,
            "archive SHA-256 mismatch or size limit exceeded")
    reader = zlib.decompressobj(16 + zlib.MAX_WBITS)
    tar = reader.decompress(data, MAX_SIZE + 1)
    require(reader.eof and not reader.unused_data and len(tar) <= MAX_SIZE,
            "invalid full release archive")
    select(io.BytesIO(tar), release, None)
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("init")
    publish = commands.add_parser("publish")
    publish.add_argument("release")
    publish.add_argument("sha256")
    commands.add_parser("rollback").add_argument("release")
    args = parser.parse_args()
    if args.action == "init":
        # Also allow the established, unmarked Docker lab. Never enroll a static tree.
        require(not any(SITE.iterdir()) or all((SITE / name).is_dir()
                for name in ("state", "assets", "incoming", "releases")), "unknown lab volume")
        check_target(SITE, HOST, initialize=True)
        return
    require(RELEASE.fullmatch(args.release), "invalid release ID")
    check_target(SITE, HOST)
    if args.action == "publish":
        data = preflight(sys.stdin.buffer, args.release, args.sha256)
        check_target(SITE, HOST)
        attempt = "ci-" + uuid.uuid4().hex
        # Keep the original privilege drop and completion protocol for receive.
        subprocess.run([sys.executable, "/tools/release.py", "receive", attempt],
                       input=data, check=True)
    else:
        require((SITE / "state" / (args.release + ".verified")).is_file(),
                "unverified rollback target")
    publisher = Publisher()
    with publisher.locked():
        publisher.recover()
        if args.action == "publish":
            publisher.verify_archive(attempt, args.release, args.sha256)
        publisher.activate(args.release, rollback=args.action == "rollback")


if __name__ == "__main__":
    run(main)
