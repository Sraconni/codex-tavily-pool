"""Exercise release gates locally. No GitHub credentials, tag writes or network calls."""
import os
import sys
import tarfile
import tempfile
import unittest
import zipfile
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / ".github/scripts"))
import licenses
import release

import package


def archive(kind, entries):
    stream = BytesIO()
    if kind == "zipball":
        with zipfile.ZipFile(stream, "w") as z:
            for path, data in entries.items():
                z.writestr(path, data)
    else:
        with tarfile.open(fileobj=stream, mode="w:gz") as z:
            for path, data in entries.items():
                member = tarfile.TarInfo(path)
                member.size = len(data)
                z.addfile(member, BytesIO(data))
    return stream.getvalue()


class ReleaseTests(unittest.TestCase):
    def test_source_archives(self):
        tracked = {"LICENSE", "mcp/pack.py", "src-tauri/icons/icon.png"}
        files = {"owner-repo-abc/" + path: (ROOT / path).read_bytes() for path in tracked}
        for kind in ("zipball", "tarball"):
            release.verify_archive(archive(kind, files), kind, tracked)
            for wrong in (
                {k: v for k, v in files.items() if not k.endswith("/LICENSE")},
                files | {"owner-repo-abc/LICENSE": b"?" * len(files["owner-repo-abc/LICENSE"])},
                files | {"other/mcp/pack.py": b"unexpected"},
                files | {"owner-repo-abc/../other": b"unsafe"},
            ):
                with self.assertRaises(ValueError):
                    release.verify_archive(archive(kind, wrong), kind, tracked)

    def test_release_refuses_untracked_build_inputs(self):
        with patch.object(release.subprocess, "check_output", side_effect=["abc\n", b"LICENSE\0"]):
            with self.assertRaisesRegex(ValueError, "missing from Git"):
                release.verify_sources("abc")

    def test_tag_and_branch_protection(self):
        with patch.object(release, "api", return_value=[{"ref": "refs/tags/" + package.VERSION}]):
            with self.assertRaisesRegex(RuntimeError, "already exists"):
                release.available()
        with patch.dict(os.environ, GITHUB_REF="refs/heads/feat-ui"):
            with self.assertRaisesRegex(RuntimeError, "master"):
                release.main("plan")

    def test_two_assets_and_private_receipt(self):
        # A data-only fixture exercises the package header and receipt checks.
        with tempfile.TemporaryDirectory(dir=ROOT / "build") as temp, patch.object(release, "ASSETS", Path(temp)):
            folder = Path(temp)
            exe = folder / package.BINARY.name
            receipt = folder / package.RECEIPT.name
            sums = folder / "SHA256SUMS"
            header = bytearray(256)
            header[:2] = b"MZ"
            header[60:64] = (128).to_bytes(4, "little")
            header[128:134] = b"PE\0\0\x64\x86"
            header[220:222] = b"\x02\x00"
            exe.write_bytes(header + ("ProductVersion\0" + package.VERSION + "\0").encode("utf-16-le"))
            receipt.write_text(package.inputs() + package.digest(exe), encoding="utf-8")
            sums.write_bytes(package.checksums(exe).encode("ascii"))
            hashes = release.verify_assets()
            self.assertEqual(set(hashes), {"research-switch.exe", "SHA256SUMS"})
            with patch.object(Path, "read_text", return_value=f"# [{package.VERSION}] Fixture\n{{commit}}"):
                title, body = release.notes("abc123")
            self.assertEqual(body, "abc123")
            self.assertNotIn("{commit}", body)
            uploaded = [{"name": key, "digest": "sha256:" + value} for key, value in hashes.items()]
            draft = {"target_commitish": "abc123", "tag_name": package.VERSION, "draft": True,
                     "assets": uploaded, "body": body, "name": title, "id": 42}
            with (patch.dict(os.environ, GITHUB_REPOSITORY="test/project"),
                  patch.object(release, "available"), patch.object(release, "output"),
                  patch.object(release, "api", return_value=[[draft]]),
                  patch.object(release.subprocess, "run") as run):
                release.draft("abc123", title, body)
                command = run.call_args.args[0]
                self.assertIn("--draft", command)
                self.assertEqual(set(command[command.index("--notes-file") + 2:]), {str(exe), str(sums)})
            extra = folder / "README.md"
            extra.write_text("extra")
            with self.assertRaisesRegex(ValueError, "Unexpected"):
                release.verify_assets()
            extra.unlink()
            sums.write_bytes(b"old checksums\n")
            with self.assertRaisesRegex(ValueError, "checksums"):
                release.verify_assets()
            sums.write_bytes(package.checksums(exe).encode("ascii"))
            exe.write_bytes(exe.read_bytes() + b"modified")
            sums.write_bytes(package.checksums(exe).encode("ascii"))
            with self.assertRaisesRegex(RuntimeError, "EXE or source"):
                release.verify_assets()

    def test_review_required_for_missing_or_changed_licenses(self):
        notices = licenses.read("THIRD-PARTY-NOTICES.txt")
        licenses.check_notices(notices, {"option-ext-0.2.0 (Cargo)"})
        with self.assertRaisesRegex(ValueError, "Don Owens"):
            licenses.check_notices(notices.replace("Don Owens", ""), set())
        with self.assertRaisesRegex(ValueError, "unknown-package"):
            licenses.check_notices(notices, {"unknown-package 1.0 (npm)"})
        with self.assertRaisesRegex(ValueError, "Review the licenses"):
            licenses.compare("example | MIT", "example | MPL-2.0")
        self.assertEqual(len(list(licenses.vendor_notices(notices))), 3)
        with self.assertRaisesRegex(ValueError, "skills.zip"):
            list(licenses.vendor_notices(notices.replace("Alpha AI Technologies", "changed")))


if __name__ == "__main__":
    (ROOT / "build").mkdir(exist_ok=True)
    unittest.main()
