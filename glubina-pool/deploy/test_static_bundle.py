"""Local tests using the production packer and synthetic data only."""
import hashlib
import io
import json
import os
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import release
import static_bundle as static


class StaticBundle(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.archive = self.root / "release.tar.gz"
        self.output = self.root / "staging"
        self.job = self.root / "job.json"
        export = self.root / "out"
        self.files = {
            "index.html": b"<head></head>home",
            "404.html": b"<head></head>missing",
            "calculator/index.html": b"<head></head>calculator",
            "calculator/__next.calculator.__PAGE__.txt": b"segment",
            "blog/article/__next.blog.$d$slug.__PAGE__.txt": b"post",
            "services/servis/__next.services/servis/__PAGE__.txt": b"service",
            "_next/static/chunks/01abc234def56.js": b"/* script */",
            "content/portfolio/example/01.jpg": b"picture",
        }
        for name, data in (self.files | {
            "campaigns.json": b"{}",
            "_next/static/BuildID/_buildManifest.js": b"metadata",
            "robots.txt": b"robots",
            "sitemap.xml": b"sitemap",
        }).items():
            path = export / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        handler = self.root / "send-form.php"
        handler.write_bytes(b"<?php exit;")
        self.info = release.build(export, handler, "a" * 40, self.archive)
        self.job.write_text(json.dumps(self.info))
        with tarfile.open(self.archive) as source:
            self.original = [(item.name, source.extractfile(item).read()) for item in source]

    def build(self):
        return static.build(self.root, self.output, self.info["release"], self.info["sha256"])

    def rewrite(self, entries, kind=tarfile.REGTYPE):
        # Recompute the outer checksum so malformed entries reach the inner checks.
        with tarfile.open(self.archive, "w:gz") as archive:
            for name, data in entries:
                item = tarfile.TarInfo(name)
                item.type = kind
                if kind in (tarfile.SYMTYPE, tarfile.LNKTYPE):
                    item.linkname = "../../outside"
                item.size = len(data)
                archive.addfile(item, io.BytesIO(data))
        self.info["sha256"] = release.digest(self.archive)
        self.job.write_text(json.dumps(self.info))

    def rejected(self, reason):
        with self.assertRaisesRegex(release.ReleaseError, reason):
            self.build()
        self.assertFalse(self.output.exists())
        self.assertFalse((self.root / "outside").exists())

    def test_exact_subset_and_detached_integrity(self):
        original = self.archive.read_bytes()
        checksum = self.build()
        self.assertEqual(self.archive.read_bytes(), original)
        index = self.output / "static.json"
        self.assertEqual(release.digest(index), checksum)
        record = json.loads(index.read_bytes())
        self.assertEqual(record, self.info | {"host": static.HOST, "files": {
            name: [len(data), hashlib.sha256(data).hexdigest()] for name, raw in self.files.items() for data in [static.transform(name, raw)]
        }})
        public = self.output / "public"
        for name, data in self.files.items():
            self.assertEqual((public / name).read_bytes(), static.transform(name, data))
        static.verify(self.output, checksum)
        with self.assertRaisesRegex(release.ReleaseError, "must be new"):
            self.build()
        for name in ("index.html", "extra.php"):
            (public / name).write_bytes(b"changed")
            with self.assertRaises(release.ReleaseError):
                static.verify(self.output, checksum)
            if name in self.files:
                (public / name).write_bytes(self.files[name])
        index.write_bytes(b"{}")
        with self.assertRaisesRegex(release.ReleaseError, "manifest mismatch"):
            static.verify(self.output, checksum)

    def test_untrusted_job_and_corrupt_archive(self):
        self.job.write_text("{}")
        self.rejected("job mismatch")
        self.job.write_text(json.dumps(self.info))
        self.archive.write_bytes(self.archive.read_bytes()[:-10])
        self.rejected("SHA-256")

    def test_bad_manifest_or_modified_excluded_handler(self):
        self.rewrite(self.original[1:])
        self.rejected("manifest")
        self.rewrite([(name, b"changed" if name.endswith(".php") else data)
                      for name, data in self.original])
        self.rejected("manifest")

    def test_links_and_special_entries(self):
        for kind in (tarfile.SYMTYPE, tarfile.LNKTYPE, tarfile.FIFOTYPE, tarfile.DIRTYPE):
            with self.subTest(kind=kind):
                self.rewrite([("public/index.html", b"")], kind)
                self.rejected("unsupported")

    def test_paths_and_duplicates(self):
        for name in ("public/../../outside", "/public/index.html", "public//index.html",
                     "public/./index.html", "public/..\\outside", "public/.env",
                     "public/.htaccess", "public/index.html", "public/shell.php"):
            with self.subTest(name=name):
                self.rewrite(self.original + [(name, b"")])
                self.rejected("unsupported|private")

    def test_unknown_files_are_not_silently_copied(self):
        for name in ("admin.html", "analytics.js", "config.json", "receipts-aa.json",
                     "leads.csv", "backup.zip", "web.config", "php.ini", "index.html:secret", "blog/con/index.html",
                     "_next/static/chunks/payload.php.js", "content/reviews/test/x.cgi.jpg"):
            with self.subTest(name=name):
                self.rewrite(self.original + [("public/" + name, b"data")])
                self.rejected("unexpected static path")

    def test_unsafe_content(self):
        for data in (b"-----BEGIN PRIVATE KEY-----", b"123456:" + b"A" * 36, b"<?PHP echo 1;"):
            self.rewrite([("public/index.html", data)])
            self.rejected("credential|PHP")

    def test_expansion_limit(self):
        with patch.object(static, "MAX_SIZE", self.archive.stat().st_size):
            self.rejected("size limit")

    def test_direct_analytics_loader(self):
        for name in ("index.html", "_next/static/chunks/01abc234def56.js"):
            self.rewrite([("public/" + name, b"https://mc.yandex.ru/metrika/tag.js")])
            self.rejected("analytics")

    def test_extra_directory_or_missing_file(self):
        checksum = self.build()
        public = self.output / "public"
        extra = public / "logs"
        extra.mkdir()
        with self.assertRaisesRegex(release.ReleaseError, "unsafe"):
            static.verify(self.output, checksum)
        extra.rmdir()
        (public / "index.html").unlink()
        with self.assertRaisesRegex(release.ReleaseError, "inventory"):
            static.verify(self.output, checksum)

    def test_link_after_creation(self):
        checksum = self.build()
        target = self.output / "public/index.html"
        os.link(target, self.root / "alias")
        with self.assertRaisesRegex(release.ReleaseError, "unsafe"):
            static.verify(self.output, checksum)


if __name__ == "__main__":
    unittest.main()
