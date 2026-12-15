"""Run only with the empty, disposable Docker tmpfs mounts in integrations.sh."""
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zlib

import deliver_production as full
import deliver_staging as stage
import release
import static_bundle


def snapshot(root):
    def item(path):
        info = path.lstat()
        content = (os.readlink(path) if path.is_symlink() else
                   release.digest(path) if path.is_file() else None)
        return info.st_ino, info.st_mode, info.st_mtime_ns, content

    return {path: item(path) for path in [root, *root.rglob("*")]}


def invoke(module, *args, data=b""):
    with patch.object(sys, "argv", ["test", *args]), patch.object(sys, "stdin") as stdin:
        stdin.buffer = io.BytesIO(data)
        module.main()


class Delivery(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        mounts = Path("/proc/mounts").read_text().splitlines()
        for root in (stage.ROOT, full.SITE):
            if not any(row.split()[1:3] == [str(root), "tmpfs"] for row in mounts) or any(root.iterdir()):
                raise RuntimeError("Only fresh tmpfs targets are allowed")
        invoke(stage, "init")
        invoke(full, "init")
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        base = Path(temp.name)
        cls.bundle = base / "bundle"
        export = base / "export"
        (export / "calculator").mkdir(parents=True)
        (export / "_next/static/chunks").mkdir(parents=True)
        (export / "_next/static/chunks/01abc234def56.js").write_bytes(b"// fixture")
        (export / "calculator/index.html").write_bytes(b"<head></head>calculator")
        (export / "404.html").write_bytes(b"<head></head>404")
        handler = base / "send-form.php"
        handler.write_text("<?php exit;")
        (export / "index.html").write_bytes(b"<head></head>home")
        archive = base / "release.tar.gz"
        job = release.build(export, handler, "a" * 40, archive)
        (base / "job.json").write_text(json.dumps(job))
        cls.raw = archive.read_bytes()
        cls.release, cls.sha = job["release"], job["sha256"]
        cls.checksum = static_bundle.build(base, cls.bundle, cls.release, cls.sha)
        cls.second = base / "second.tar.gz"
        (export / "index.html").write_bytes(b"<head></head>next")
        cls.job2 = release.build(export, handler, "b" * 40, cls.second)
        source = patch.object(stage, "SOURCE", cls.bundle)
        source.start()
        cls.addClassCleanup(source.stop)

    def reject(self, module, *args, **kwargs):
        before = snapshot(full.SITE), snapshot(stage.ROOT)
        with self.assertRaises((ValueError, OSError, zlib.error)):
            invoke(module, *args, **kwargs)
        self.assertEqual(before, (snapshot(full.SITE), snapshot(stage.ROOT)))

    def test_swapped_roots(self):
        with patch.object(stage, "ROOT", full.SITE):
            with self.assertRaisesRegex(release.ReleaseError, "target marker"):
                invoke(stage, "install", self.checksum)
        with patch.object(full, "SITE", stage.ROOT):
            with self.assertRaisesRegex(release.ReleaseError, "target marker"):
                invoke(full, "publish", self.release, self.sha, data=self.raw)

    def test_wrong_artifacts_even_with_correct_digests(self):
        with patch.object(stage, "SOURCE", self.bundle.parent):
            self.reject(stage, "install", self.sha)
        data = (self.bundle / "static.json").read_bytes()
        self.reject(full, "publish", self.release, self.checksum, data=data)
        # A tar of public/ is still not a verified release.
        data = io.BytesIO()
        with tarfile.open(fileobj=data, mode="w:gz") as archive:
            for path in (self.bundle / "public").rglob("*"):
                if path.is_file():
                    archive.add(path, arcname=str(path.relative_to(self.bundle)))
        raw = data.getvalue()
        self.reject(full, "publish", self.release, hashlib.sha256(raw).hexdigest(), data=raw)

    def test_bad_checksums_and_id(self):
        self.reject(stage, "install", "0" * 64)
        self.reject(full, "publish", self.release, self.sha, data=self.raw[:-1])
        self.reject(full, "publish", self.job2["release"], self.sha, data=self.raw)
        self.reject(full, "rollback", "bad-id")

    def test_bad_host_and_tampered_file(self):
        index = self.bundle / "static.json"
        saved = index.read_bytes()
        page = self.bundle / "public/index.html"
        try:
            index.write_text(json.dumps(json.loads(saved) | {"host": full.HOST}))
            self.reject(stage, "install", release.digest(index))
            index.write_bytes(saved)
            page.write_bytes(b"tampered")
            self.reject(stage, "install", self.checksum)
        finally:
            index.write_bytes(saved)
            page.write_bytes(static_bundle.transform("index.html", b"<head></head>home"))

    def test_cross_target_link(self):
        link = stage.ROOT / "unexpected"
        link.symlink_to(full.SITE)
        try:
            self.reject(stage, "install", self.checksum)
        finally:
            link.unlink()

    def test_non_mount_and_missing_marker(self):
        with patch.object(stage, "ROOT", self.bundle):
            with self.assertRaisesRegex(release.ReleaseError, "dedicated target"):
                invoke(stage, "install", self.checksum)
        marker = stage.ROOT / ".delivery-target"
        saved = marker.with_suffix(".saved")
        marker.rename(saved)
        try:
            self.reject(stage, "install", self.checksum)
        finally:
            saved.rename(marker)

    def test_production_lock(self):
        with patch.object(release.Publisher, "probe"):
            invoke(full, "publish", self.release, self.sha, data=self.raw)
            with release.Publisher().locked():
                with self.assertRaises(BlockingIOError):
                    invoke(full, "rollback", self.release)

    def test_marker_substitution(self):
        marker = stage.ROOT / ".delivery-target"
        saved = marker.read_bytes()
        try:
            marker.write_text(json.dumps(json.loads(saved) | {"inode": -1}))
            self.reject(stage, "install", self.checksum)
        finally:
            marker.write_bytes(saved)

    def test_staging_does_not_change_active_production(self):
        # Exercise the actual receiver, PHP lint, lock, switch and rollback without HTTP.
        with patch.object(release.Publisher, "probe"):
            invoke(full, "publish", self.release, self.sha, data=self.raw)
            current = full.SITE / "current"
            self.assertTrue((current / "send-form.php").is_file())
            before = snapshot(full.SITE)
            invoke(stage, "install", self.checksum)
            self.assertEqual(before, snapshot(full.SITE))
            preview = stage.ROOT / "current"
            self.assertEqual((preview / "index.html").read_bytes(), static_bundle.transform("index.html", b"<head></head>home"))
            self.assertFalse((preview / "send-form.php").exists())
            self.assertFalse((preview / "static.json").exists())
            before = snapshot(stage.ROOT)
            invoke(full, "publish", self.job2["release"], self.job2["sha256"], data=self.second.read_bytes())
            self.assertEqual((current / "index.html").read_bytes(), b"<head></head>next")
            invoke(full, "rollback", self.release)
            self.assertEqual((current / "index.html").read_bytes(), b"<head></head>home")
            self.assertEqual(before, snapshot(stage.ROOT))


if __name__ == "__main__":
    unittest.main()
