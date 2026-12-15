"""Fail closed on a missing, relabelled or aliased local Docker volume."""
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tarfile
import zlib

from release import RELEASE, ReleaseError, require


def check_target(root, host, *, initialize=False, hosting=False):
    require(root.is_absolute() and root.resolve(strict=True) == root and root.is_dir()
            and (hosting or os.path.ismount(root)), "expected a dedicated target volume")
    info = root.stat()
    identity = {"host": host, "device": info.st_dev, "inode": info.st_ino}
    marker = root / ".delivery-target"
    if not initialize:
        entry = marker.lstat()
        require(stat.S_ISREG(entry.st_mode) and entry.st_nlink == 1
                and json.loads(marker.read_bytes()) == identity, "target marker mismatch")
    # Neither a mount at a nested path nor a link may redirect a write.
    pending = list(root.iterdir())
    while pending:
        path = pending.pop()
        entry = path.lstat()
        require(entry.st_dev == info.st_dev, "unexpected nested filesystem")
        if (not hosting or host != "test.glubina-pool.ru") and path.parent == root and path.name in (
                "current", "candidate", "current.new", "candidate.new"):
            target = Path(os.readlink(path))
            require(len(target.parts) == 3 and target.parts[0] == "releases"
                    and RELEASE.fullmatch(target.parts[1]) and target.parts[2] == "public"
                    and (root / target).is_dir(), "unexpected release link")
        elif stat.S_ISDIR(entry.st_mode):
            pending.extend(path.iterdir())
        else:
            require(stat.S_ISREG(entry.st_mode), "unexpected link or special file")
            if hosting and entry.st_nlink > 1:
                parts = path.relative_to(root).parts
                require(host != "test.glubina-pool.ru" and (parts[0] == "assets" or
                        (parts[0] == "releases" and parts[2:5] == ("public", "_next", "static"))),
                        "unexpected hardlink")
    for name in ("incoming", "releases", "state", "assets"):
        path = root / name
        require(not path.exists() or path.is_dir(), "invalid target layout")
    if initialize:
        # Explicit one-time enrollment. Never overwrite another target's marker.
        with marker.open("x", encoding="ascii") as output:
            json.dump(identity, output)


def run(command):
    try:
        command()
    except ReleaseError as error:
        sys.exit(f"Delivery rejected: {error}")
    except (OSError, EOFError, ValueError, TypeError, KeyError, tarfile.TarError,
            zlib.error, subprocess.CalledProcessError):
        sys.exit("Delivery rejected: invalid target, artifact or operation")
