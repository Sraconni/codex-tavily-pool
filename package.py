"""Verify a Windows build and stage the two downloadable release assets."""
import json
import re
import shutil
import tomllib
from contextlib import contextmanager
from hashlib import sha256
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parent
NAME = "research-switch"
BINARY = ROOT / "build" / "bin" / (NAME + ".exe")
RECEIPT = BINARY.with_name("inputs.sha256")
OUTPUTS = ROOT / "outputs"
VERSION = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
# Prerelease labels belong to the release, not the installed application.
if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", VERSION):
    raise RuntimeError("Expected a numeric major.minor.patch application version.")
RELEASE = OUTPUTS / VERSION
ASSETS = (BINARY.name, "SHA256SUMS")

# The build receipt ties the EXE to these exact sources, even without Git.
# GitHub provides source archives. The release job checks both against the commit.
FILES = (
    "LICENSE", "README.md", "THIRD-PARTY-NOTICES.txt", ".gitattributes", ".gitignore",
    "build.py", "package.py", "assets/mark.svg",
    "assets/screenshots/key-pool.png", "assets/screenshots/mcp-and-skills.png", "assets/screenshots/usage-dark.png",
    ".github/workflows/build.yml", ".github/workflows/release.yml",
    ".github/scripts/licenses.py", ".github/licenses.lock", ".github/scripts/release.py",
    "src/assets/providers/tavily-mark-black.svg", "src/assets/providers/tavily-mark-offwhite.svg",
    "src/assets/providers/exa-logomark-blue.svg", "src/assets/providers/exa-logomark-white.svg",
    "components.json", "index.html", "package.json", "package-lock.json",
    "tsconfig.json", "vite.config.ts", "playwright.config.ts",
    "src/main.tsx", "src/App.tsx", "src/styles.css",
    "src/styles/pages.css", "src/styles/pool.css",
    "src/i18n/index.ts", "src/i18n/zh-CN.ts", "src/i18n/en.ts", "src/i18n/native.ts",
    "src/hooks/useManager.ts", "src/hooks/useIntegrations.ts", "src/hooks/usePreferences.ts",
    "src/lib/api.ts", "src/lib/pool.ts", "src/lib/utils.ts",
    "src/components/icons.ts", "src/components/ui/core.tsx",
    "src/components/Clients.tsx", "src/components/Detail.tsx", "src/components/Dialogs.tsx", "src/components/LicenseReader.tsx",
    "src/components/Pool.tsx", "src/components/ProviderMark.tsx", "src/components/ProviderPicker.tsx", "src/components/Rotation.tsx",
    "src/components/Settings.tsx", "src/components/Setup.tsx", "src/components/Shell.tsx",
    "src/components/Statistics.tsx",
    "src-tauri/Cargo.toml", "src-tauri/Cargo.lock", "src-tauri/build.rs",
    "src-tauri/tauri.conf.json", "src-tauri/capabilities/main.json",
    "src-tauri/icons/icon.ico", "src-tauri/icons/icon.png",
    "src-tauri/src/commands.rs", "src-tauri/src/health.rs", "src-tauri/src/main.rs", "src-tauri/src/provider.rs",
    "src-tauri/src/runtime.rs", "src-tauri/src/storage.rs", "src-tauri/src/tests.rs",
    "src-tauri/src/usage.rs", "src-tauri/src/vault.rs",
    "mcp/health.sql", "mcp/pack.py", "mcp/manage.py", "mcp/server.py", "mcp/github.py", "mcp/exa_tools.py",
    "mcp/local_files.py", "mcp/skill_manager.py", "mcp/migration.py", "mcp/Exa-LICENSE.txt", "mcp/exa-source.md",
    "vendor/python.zip", "vendor/tomlkit.whl", "vendor/skills.zip",
    "tests/integration.py", "tests/lifecycle.py", "tests/relocation.py", "tests/test_exa.py", "tests/test_router.py",
    "tests/pool.test.ts", "tests/i18n.test.ts", "tests/ui.spec.ts", "tests/desktop.ps1",
    "tests/test_release.py",
)


def checked(path):
    if not path.is_relative_to(ROOT) or path.resolve() != path or path.is_symlink():
        raise RuntimeError("Unexpected link or path outside the project.")
    return path


def digest(path):
    return sha256(checked(path).read_bytes()).hexdigest()


def check_versions():
    cargo = tomllib.loads(checked(ROOT / "src-tauri/Cargo.toml").read_text(encoding="utf-8"))
    cargo_lock = tomllib.loads(checked(ROOT / "src-tauri/Cargo.lock").read_text(encoding="utf-8"))
    app_versions = [p["version"] for p in cargo_lock["package"] if p["name"] == NAME]
    lock = json.loads(checked(ROOT / "package-lock.json").read_text(encoding="utf-8"))
    tauri = json.loads(checked(ROOT / "src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
    if (cargo["package"]["version"] != VERSION or app_versions != [VERSION]
            or lock["version"] != VERSION
            or lock["packages"][""]["version"] != VERSION
            or tauri["version"] != "../package.json"):
        raise RuntimeError("Inconsistent version in project manifests.")


def inputs():
    check_versions()
    if len(set(FILES)) != len(FILES):
        raise RuntimeError("Duplicate source path.")
    return "".join(f"{digest(ROOT / name)}  {name}\n" for name in FILES)


def record(original):
    if inputs() != original:
        raise RuntimeError("Source changed during build. Rebuild before packaging.")
    checked(RECEIPT).write_text(original + digest(BINARY), encoding="utf-8")


def verify_build(binary=BINARY, receipt=RECEIPT):
    blob = checked(binary).read_bytes()
    pe = int.from_bytes(blob[60:64], "little")
    if (blob[:2] != b"MZ" or blob[pe:pe+6] != b"PE\0\0\x64\x86" or
            int.from_bytes(blob[pe+92:pe+94], "little") != 2):
        raise RuntimeError("Expected a Windows x64 GUI executable.")
    if ("ProductVersion\0" + VERSION + "\0").encode("utf-16-le") not in blob:
        raise RuntimeError("Windows product version differs from the source. Rebuild before packaging.")
    for root in (ROOT, Path.home()):
        if root == Path(root.anchor):
            continue
        for path in (str(root), root.as_posix()):
            if any(path.encode(enc) in blob for enc in ("utf-8", "utf-16-le")):
                raise RuntimeError("Build contains a private path. Check source path remapping.")
    if checked(receipt).read_text(encoding="utf-8") != inputs() + sha256(blob).hexdigest():
        raise RuntimeError("The EXE or source changed. Run python build.py release first.")
    if "(LICENSE)" not in (ROOT / "README.md").read_text(encoding="utf-8"):
        raise RuntimeError("Missing README license link.")


def checksums(binary):
    return f"{digest(binary)}  {BINARY.name}\n"


def remove_generated(folder):
    """Discard only the known generated files, never a directory tree."""
    checked(folder)
    if folder.parent != OUTPUTS or not folder.name.startswith(".release-"):
        raise RuntimeError("Unexpected staging directory.")
    for name in ASSETS:
        checked(folder / name).unlink(missing_ok=True)
    folder.rmdir()


@contextmanager
def staging():
    # Windows makes tempfile directories private to the account that builds
    # the app. A normal sibling inherits the destination's access rules.
    folder = checked(OUTPUTS / (".release-" + uuid4().hex))
    folder.mkdir()
    try:
        yield folder
    finally:
        if folder.exists():
            remove_generated(folder)


def main():
    verify_build()
    checked(OUTPUTS).mkdir(exist_ok=True)
    checked(RELEASE)
    with staging() as stage:
        dest = stage / BINARY.name
        shutil.copyfile(checked(BINARY), dest)
        verify_build(dest)
        checks = checksums(dest)
        (stage / "SHA256SUMS").write_text(checks, encoding="ascii", newline="\n")
        verify_build()
        if RELEASE.exists():
            # Only refresh files from a prior, unmodified release. Never
            # overwrite a user edit or touch any historical release.
            manifest = checked(RELEASE / "SHA256SUMS")
            if {p.name for p in RELEASE.iterdir()} != set(ASSETS):
                raise RuntimeError("The release directory contains other files. It was left untouched.")
            current = checksums(RELEASE / BINARY.name)
            if manifest.read_bytes() != current.encode("ascii"):
                raise RuntimeError("Existing release was edited. Preserve it before repackaging.")
            if current == checks:
                print("Verified identical release in", RELEASE.relative_to(ROOT))
                return
            backup = checked(OUTPUTS / (".release-previous-" + uuid4().hex))
            RELEASE.rename(backup)
            try:
                stage.rename(RELEASE)
            except OSError:
                backup.rename(RELEASE)
                raise
            remove_generated(backup)
        else:
            stage.rename(RELEASE)
        print("Verified Windows x64 GUI against", len(FILES), "build inputs.")
        print(checks, end="")
        print("Release:", RELEASE.relative_to(ROOT))


if __name__ == "__main__":
    main()
