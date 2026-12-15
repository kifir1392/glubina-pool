"""Install only a verified static directory on the isolated staging volume."""
import argparse
import fcntl
import os
from pathlib import Path
import shutil
import tempfile

from delivery_guard import check_target, run
from release import require, sync_dir
from static_bundle import HOST, verify


ROOT = Path("/staging")
SOURCE = Path("/artifact")


def install(checksum):
    check_target(ROOT, HOST)
    require(SOURCE.resolve(strict=True) == SOURCE and not SOURCE.samefile(ROOT)
            and ROOT not in SOURCE.parents and SOURCE not in ROOT.parents, "overlapping paths")
    release = verify(SOURCE, checksum)["release"]
    with (ROOT / ".delivery-target").open("rb") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        check_target(ROOT, HOST)
        incoming, releases = ROOT / "incoming", ROOT / "releases"
        incoming.mkdir(exist_ok=True, mode=0o700)
        releases.mkdir(exist_ok=True)
        destination = releases / release
        if destination.exists():
            verify(destination, checksum)
        else:
            with tempfile.TemporaryDirectory(dir=incoming) as temp:
                copy = Path(temp) / "bundle"
                shutil.copytree(SOURCE, copy, symlinks=True, copy_function=shutil.copyfile)
                verify(copy, checksum)
                copy.rename(destination)
                sync_dir(releases)
        with tempfile.TemporaryDirectory(dir=incoming) as temp:
            link = Path(temp) / "new"
            link.symlink_to(destination.relative_to(ROOT) / "public")
            os.replace(link, ROOT / "current")
        sync_dir(ROOT)
    print(f"Local staging: {HOST} {release}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("init")
    commands.add_parser("install").add_argument("checksum")
    args = parser.parse_args()
    if args.action == "init":
        require(not any(ROOT.iterdir()), "staging volume must be empty")
        check_target(ROOT, HOST, initialize=True)
    else:
        install(args.checksum)


if __name__ == "__main__":
    run(main)
