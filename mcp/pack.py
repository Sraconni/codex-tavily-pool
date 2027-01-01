"""Make one deterministic, offline payload from the three pinned upstream archives."""

import hashlib
import json
import re
import sys
import zipfile
from pathlib import Path

base = Path(__file__).resolve().parents[1]
digests = {
    "python.zip": "90b4e5b9898b72d744650524bff92377c367f44bd5fbd09e3148656c080ad907",
    "tomlkit.whl": "c89c649d79ee40629a9fda55f8ace8c6a1b42deb912b2a8fd8d942ddadb606b0",
    "skills.zip": "59ab6efc7dc9a4c4e03310e56cbc1906f1ad39e77bee7f5e8db124ed9d6f2158",
}
# Keep only the app version in the standalone runtime.
version = json.loads((base / "package.json").read_text(encoding="utf-8"))["version"]
inputs = {"VERSION": version.encode("ascii")}
# Keep the notices accessible even when the installed MCP runs without the GUI.
inputs["research-switch-LICENSE.txt"] = (base / "LICENSE").read_bytes()
inputs["THIRD-PARTY-NOTICES.txt"] = (base / "THIRD-PARTY-NOTICES.txt").read_bytes()
for key, value in digests.items():
    p = base / "vendor" / key
    if hashlib.sha256(p.read_bytes()).hexdigest() != value:
        raise ValueError("Checksum mismatch: " + key)
    with zipfile.ZipFile(p) as z:
        for name in z.namelist():
            if name.endswith("/"):
                continue
            out = None
            if key == "python.zip":
                out = name
            elif key == "tomlkit.whl":
                if name.startswith("tomlkit/") and name.endswith(".py"):
                    out = name
                if name.endswith("/LICENSE"):
                    out = "tomlkit-LICENSE.txt"
            elif key == "skills.zip":
                rel = name.partition("/")[2]
                if rel == "LICENSE":
                    out = "Tavily-Skills-LICENSE.txt"
                if re.fullmatch(
                    r"skills/(core|tasks|developers)/tavily-[a-z]+/(references/)?[A-Za-z0-9-]+\.md", rel
                ):
                    out = "skills/" + rel.split("/", 2)[2]
            if out:
                if out in inputs or ".." in out or "\\" in out or ":" in out or out.startswith("/"):
                    raise ValueError(out)
                inputs[out] = z.read(name)
for name in (
    "server.py",
    "health.sql",
    "exa_tools.py",
    "manage.py",
    "migration.py",
    "github.py",
    "local_files.py",
    "skill_manager.py",
    "Exa-LICENSE.txt",
    "exa-source.md",
):
    inputs[name] = (base / "mcp" / name).read_bytes()
if sum(n.endswith("/SKILL.md") for n in inputs) != 6:
    raise ValueError("Missing skills")
for name in (
    "python.exe",
    "LICENSE.txt",
    "tomlkit-LICENSE.txt",
    "Tavily-Skills-LICENSE.txt",
    "python313._pth",
):
    if name not in inputs:
        raise ValueError(name)
output = Path(sys.argv[1]).absolute() if len(sys.argv) > 1 else base / "build/obj/local-mcp.zip"
obj = output.parent
if obj.resolve() != obj:
    raise RuntimeError("Unexpected linked build directory.")
obj.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(output, "w") as z:
    for name, data in sorted(inputs.items()):
        z.writestr(zipfile.ZipInfo(name), data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
print("Verified offline runtime, MIT notices and 6 upstream skills")
