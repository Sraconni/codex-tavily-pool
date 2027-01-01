"""Check the reviewed Windows dependency set after npm run build.

Inspect the diff and upstream license files, then update THIRD-PARTY-NOTICES.txt.
Only after review, run this script with --record locally and review the lock diff.
The normal check and CI never refresh the baseline.
"""
import argparse
import difflib
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
import tomllib
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
BASELINE = ROOT / ".github/licenses.lock"
APP = "research-switch"
VENDOR = {"python.zip": "LICENSE.txt", "tomlkit.whl": "/LICENSE", "skills.zip": "/LICENSE"}
SUPPLEMENTAL = (
    "https://www.tavily.com/brand", "https://exa.ai/brand", "Copyright (c) 2025 Exa Labs",
    "Kubai Icons: third-party notices", "Lucide Icons and Contributors", "Feather",
    "shadcn/ui (adapted UI components)", "Copyright 2013 Google Inc.", "Dmitry Vyukov",
    "The Go Programming Language", "Rust standard library (MIT)",
    "Microsoft WebView2LoaderStatic.lib", "Copyright (C) Microsoft Corporation.",
    "Microsoft Distributable Code", "MT19937", "Makoto Matsumoto", "cfuhash",
    "Don Owens", "libmpdec", "Stefan Krah", "option-ext/0.2.0/download",
)


def read(name):
    return (ROOT / name).read_text(encoding="utf-8")


def fingerprint(value):
    return sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def rust_dependencies(edges):
    output = subprocess.check_output([
        "cargo", "tree", "--locked", "--manifest-path", "src-tauri/Cargo.toml",
        "--target", "x86_64-pc-windows-msvc", "--features", "custom-protocol",
        "--edges", edges, "--prefix", "none", "--format", "{p}|{l}",
    ], cwd=ROOT, encoding="utf-8")
    packages = {}
    for line in output.splitlines():
        if line.startswith(APP + " v"):
            continue
        package, _, license_id = line.removesuffix(" (*)").partition("|")
        name, version = package.removesuffix(" (proc-macro)").split(" v", 1)
        if not license_id or " (" in version:
            raise ValueError(f"Review the Cargo license and source for {package}.")
        packages[f"{name}-{version} (Cargo)"] = license_id
    if not packages:
        raise ValueError("Empty Cargo dependency tree.")
    return packages


def frontend_dependencies(packages, rendered):
    if not rendered:
        raise ValueError("Empty frontend inventory. Run npm run build first.")
    # CSS and bundler helpers do not appear as JS modules in the Vite report.
    used = set(rendered) | {"node_modules/tailwindcss", "node_modules/rolldown"}
    result = {}
    for path in used:
        info = packages[path]
        name = path.split("node_modules/")[-1]
        installed = json.loads(read(path + "/package.json"))
        if (installed["name"] != name or installed["version"] != info["version"]
                or installed.get("license") != info.get("license") or not info.get("license")):
            raise ValueError(f"Unexpected installed dependency or license: {path}")
        result[f"{name} {info['version']} (npm)"] = info["license"]
    return result


def check_notices(notices, shipped):
    headings = set(notices.splitlines())
    missing = [name for name in sorted(shipped) if name not in headings]
    missing += [part for part in SUPPLEMENTAL if part not in notices]
    if missing:
        raise ValueError("Review missing attributions in THIRD-PARTY-NOTICES.txt:\n" + "\n".join(missing))


def vendor_notices(notices):
    files = {path.name for path in (ROOT / "vendor").iterdir()}
    if files != VENDOR.keys():
        raise ValueError("Review new or missing vendor archives: " + str(sorted(files ^ VENDOR.keys())))
    for name, suffix in VENDOR.items():
        path = ROOT / "vendor" / name
        with ZipFile(path) as archive:
            member, = [key for key in archive.namelist() if key.endswith(suffix)]
            license_text = archive.read(member).decode("utf-8-sig")
        if not license_text.strip() or " ".join(license_text.split()) not in " ".join(notices.split()):
            raise ValueError(f"Missing or outdated license for {name}.")
        yield f"vendor/{name} {sha256(path.read_bytes()).hexdigest()}"


def snapshot():
    npm = json.loads(read("package-lock.json"))["packages"]
    cargo = tomllib.loads(read("src-tauri/Cargo.lock"))["package"]
    # Include inactive targets and tools. An app-only version bump is independent
    # of third-party review, while checksums, sources and dependency edges matter.
    npm[""].pop("version")
    for item in cargo:
        if item["name"] == APP:
            item.pop("version")
    normal = rust_dependencies("normal,no-proc-macro")
    built = rust_dependencies("normal,build")
    rendered = json.loads(read("build/frontend-packages.json"))
    frontend = frontend_dependencies(npm, rendered)
    shipped = normal | frontend
    notices = read("THIRD-PARTY-NOTICES.txt")
    check_notices(notices, shipped)
    if read("mcp/Exa-LICENSE.txt").strip() not in notices:
        raise ValueError("Missing Exa MCP Server license text.")
    assets = sorted((ROOT / "src/assets/providers").glob("*.svg"))
    if len(assets) != 4 or any(path.name not in notices for path in assets):
        raise ValueError("Review the provider marks and their attributions.")
    lines = [
        "# Reviewed Windows x64 dependency licenses. See .github/scripts/licenses.py.",
        "# Graph hashes include build tools, optional dependencies and other platforms.",
        "Cargo.lock " + fingerprint(cargo),
        "package-lock.json " + fingerprint(npm),
        "THIRD-PARTY-NOTICES.txt " + sha256(notices.encode()).hexdigest(),
        *vendor_notices(notices),
        *(f"src/assets/providers/{p.name} {sha256(p.read_bytes()).hexdigest()}" for p in assets),
        "mcp/exa-source.md " + sha256((ROOT / "mcp/exa-source.md").read_bytes()).hexdigest(),
    ]
    for title, mapping in [
        ("Windows normal dependencies", normal),
        ("Frontend JS, CSS and runtime helpers", frontend),
        ("Rust build dependencies and procedural macros", {k: built[k] for k in built.keys() - normal.keys()}),
        ("Other npm lock entries", {
            path + " " + info["version"]: info["license"]
            for path, info in npm.items()
            if path and path not in rendered and path not in ("node_modules/tailwindcss", "node_modules/rolldown")
        }),
    ]:
        lines.extend(["", "# " + title])
        lines.extend(f"{name} | {license_id}" for name, license_id in sorted(mapping.items()))
    return "\n".join(lines) + "\n"


def compare(reviewed, actual):
    if reviewed != actual:
        changes = difflib.unified_diff(reviewed.splitlines(), actual.splitlines(), "reviewed", "current", lineterm="")
        raise ValueError("Dependencies or notices changed. Review the licenses before updating "
                         ".github/licenses.lock.\n" + "\n".join(changes))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--record", action="store_true", help="Record the manually reviewed inventory.")
    args = parser.parse_args()
    if args.record and os.environ.get("CI"):
        parser.error("--record is only for local review")
    current = snapshot()
    if args.record:
        BASELINE.write_text(current, encoding="utf-8", newline="\n")
        print("Recorded", BASELINE.relative_to(ROOT))
    else:
        compare(BASELINE.read_text(encoding="utf-8"), current)
        print("Verified dependency inventory, third-party notices and original vendor licenses.")


if __name__ == "__main__":
    main()
