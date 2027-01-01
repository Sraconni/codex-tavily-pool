"""Build or test the Windows manager without installing anything globally."""
import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BUILD = ROOT / "build"
EXE = "research-switch.exe"


def local_directory(folder):
    if not folder.is_relative_to(ROOT) or folder.resolve() != folder:
        raise RuntimeError(f"Expected a directory inside the project: {folder.name}")
    folder.mkdir(exist_ok=True, parents=True)
    return folder


def remap_sources(env):
    """Rust panic locations should not expose a developer's home or project path."""
    separator = "\x1f"
    flags = (env["CARGO_ENCODED_RUSTFLAGS"].split(separator)
             if env.get("CARGO_ENCODED_RUSTFLAGS") else env.get("RUSTFLAGS", "").split())
    homes = (
        (ROOT, "/project"),
        (Path(env.get("CARGO_HOME", Path.home() / ".cargo")), "/cargo"),
        (Path(env.get("RUSTUP_HOME", Path.home() / ".rustup")), "/rustup"),
    )
    # Cargo treats a normal RUSTFLAGS value as space separated. Encoded flags
    # preserve each full path, including a workspace name containing spaces.
    for path, public in sorted(homes, key=lambda pair: len(str(pair[0]))):
        flags.append(f"--remap-path-prefix={path.resolve()}={public}")
    env["CARGO_ENCODED_RUSTFLAGS"] = separator.join(flags)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("release", "tests", "dev"), default="release", nargs="?")
    args = parser.parse_args()
    if sys.platform != "win32":
        parser.error("Use Windows x64 with the MSVC Rust toolchain.")
    tests = local_directory(BUILD / "tests")
    target = local_directory(BUILD / "target")
    npm = shutil.which("npm.cmd")
    env = dict(os.environ, CARGO_TARGET_DIR=str(target), TMP=str(tests), TEMP=str(tests),
               PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1", npm_config_update_notifier="false")
    # A local rustup installation under the ignored build directory is optional.
    # Never require system-wide PATH edits, or alter the caller's environment.
    local_cargo = BUILD / ".cargo"
    local_rust = BUILD / ".rustup"
    if (not shutil.which("cargo") and (local_cargo / "bin/cargo.exe").is_file()
            and (local_rust / "settings.toml").is_file()):
        local_directory(local_cargo / "bin")
        local_directory(local_rust)
        env.update(CARGO_HOME=str(local_cargo), RUSTUP_HOME=str(local_rust),
                   PATH=str(local_cargo / "bin") + os.pathsep + os.environ["PATH"])
    cargo = shutil.which("cargo", path=env["PATH"])
    if not npm or not cargo:
        parser.error("Install Node.js and Rust, then open a fresh terminal.")

    def run(*cmd):
        subprocess.run(cmd, cwd=ROOT, env=env, check=True)

    if not (ROOT / "node_modules/.bin/tauri.cmd").is_file():
        run(npm, "ci", "--ignore-scripts", "--no-audit", "--no-fund")

    if args.action == "dev":
        run(npm, "run", "desktop")
    elif args.action == "tests":
        run(npm, "run", "build")
        run(npm, "test")
        run(cargo, "test", "--locked", "--manifest-path", "src-tauri/Cargo.toml")
        run(sys.executable, "-B", "tests/test_release.py")
        run(sys.executable, "-B", "tests/test_router.py")
        run(sys.executable, "-B", "tests/test_exa.py")
        run(sys.executable, "-B", "tests/integration.py")
        run(npm, "run", "test:ui")
    else:
        import package
        remap_sources(env)
        before = package.inputs()
        run(npm, "run", "build:exe", "--", "--", "--locked")
        source = target / "release" / EXE
        binary = local_directory(BUILD / "bin") / EXE
        if source.resolve() != source or binary.resolve() != binary:
            raise RuntimeError("Unexpected linked binary.")
        shutil.copyfile(source, binary)
        if source.read_bytes() != binary.read_bytes():
            raise RuntimeError("The executable copy differs from the compiler output.")
        package.record(before)
        print("Built", binary.relative_to(ROOT))


if __name__ == "__main__":
    main()
