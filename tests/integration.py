"""Test the embedded service against an isolated Codex profile and test data."""

import hashlib
import json
import os
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
import zipfile
from pathlib import Path

tests = Path(__file__).resolve().parent
build = tests.parent / "build" / "tests"
if build.resolve() != build:
    raise RuntimeError("The integration folder must be inside the project.")
build.mkdir(parents=True, exist_ok=True)
profile = tempfile.TemporaryDirectory(prefix="integration-", suffix=" 中文", dir=build)
home = Path(profile.name)
codex = home / ".codex"
local = home / "AppData" / "Local"
identifier = json.loads((tests.parent / "src-tauri/tauri.conf.json").read_text(encoding="utf-8"))[
    "identifier"
]
root = local / identifier
previous = local / "TavilyCodex"
config = codex / "config.toml"
prefs = codex / "AGENTS.md"
env = {
    k: v
    for k, v in os.environ.items()
    if k.upper()
    in {
        "SYSTEMROOT",
        "WINDIR",
        "PATH",
        "TMP",
        "TEMP",
        "COMSPEC",
        "PROGRAMFILES",
        "PROGRAMFILES(X86)",
        "PATHEXT",
        "SYSTEMDRIVE",
        "NUMBER_OF_PROCESSORS",
        "PROCESSOR_ARCHITECTURE",
    }
}
env.update(
    USERPROFILE=str(home),
    HOME=str(home),
    CODEX_HOME=str(codex),
    LOCALAPPDATA=str(home / "AppData" / "Local"),
    APPDATA=str(home / "AppData" / "Roaming"),
    TMP=str(home),
    TEMP=str(home),
)
for key in ("CODEX_HOME", "LOCALAPPDATA", "APPDATA"):
    Path(env[key]).mkdir(parents=True, exist_ok=True)


def unpack():
    global runtime
    payload = home / "payload.zip"
    subprocess.run(
        [sys.executable, "-B", str(tests.parent / "mcp/pack.py"), str(payload)], check=True, cwd=home, env=env
    )
    stamp = hashlib.sha256(payload.read_bytes()).hexdigest()[:20].upper()
    runtime = root / "runtime" / stamp
    with zipfile.ZipFile(payload) as bundle:
        for member in bundle.namelist():
            assert (runtime / member).resolve().is_relative_to(runtime)
        bundle.extractall(runtime)


def call(action, provider="tavily", fail=False, review=None):
    args = [str(runtime / "python.exe"), "-I", "-B", "manage.py", action, provider]
    if action not in ("inspect", "check", "test"):
        args.append(review or call("inspect", provider)["review"])
    result = subprocess.run(
        args,
        env=env,
        cwd=runtime,
        capture_output=True,
        timeout=75,
        check=True,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    reply = json.loads(result.stdout)
    if fail:
        assert "error" in reply, action
    elif "error" in reply:
        raise RuntimeError(action + " " + reply["error"])
    return reply


def passed(name):
    print("PASS", name, flush=True)


def cfg():
    return tomllib.loads(config.read_text(encoding="utf-8-sig"))


def app_inventory():
    binary = shutil.which("codex.exe")
    if not binary:
        raise AssertionError("Codex CLI missing")
    proc = subprocess.Popen(
        [binary, "app-server", "--listen", "stdio://"],
        cwd=home,
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    messages = queue.Queue()

    def receive():
        for line in proc.stdout:
            try:
                messages.put(json.loads(line))
            except Exception:
                pass

    reader = threading.Thread(target=receive, daemon=True)
    reader.start()

    def send(id, method, params):
        obj = {"jsonrpc": "2.0", "method": method, "params": params}
        if id is not None:
            obj["id"] = id
        proc.stdin.write(json.dumps(obj).encode() + b"\n")
        proc.stdin.flush()

    def wait(i):
        end = time.monotonic() + 40
        while time.monotonic() < end:
            try:
                m = messages.get(timeout=1)
            except queue.Empty:
                if proc.poll() is not None:
                    raise RuntimeError("app server exited")
                continue
            if m.get("id") == i:
                if "error" in m:
                    raise RuntimeError("app-server error " + str(m["error"]["code"]))
                return m["result"]
        raise TimeoutError("no response for " + str(i))

    try:
        send(
            1,
            "initialize",
            {
                "clientInfo": {"name": "research_switch_check", "version": "test"},
                "capabilities": {"experimentalApi": True},
            },
        )
        wait(1)
        send(None, "initialized", {})
        send(2, "skills/list", {"cwds": [str(home)], "forceReload": True})
        actual = [t["name"] for item in wait(2)["data"] for t in item["skills"] if t.get("enabled", True)]
        expected = set(call("inspect")["names"] + call("inspect", "exa")["names"])
        for name in expected:
            assert actual.count(name) == 1, (name, actual.count(name))
        send(3, "mcpServerStatus/list", {"detail": "toolsAndAuthOnly"})
        servers = {item["name"]: item.get("tools", {}) for item in wait(3)["data"]}
        for provider in ["tavily", "exa"]:
            expected = call("inspect", provider)
            actual = servers.get(expected["local"], {})
            assert len(actual) == len(expected["tools"]), (provider, len(actual))
            assert all(any(k.endswith(tool) for k in actual) for tool in expected["tools"])
        passed("Codex app-server sees 6 official Tavily skills, 1 Exa skill and 7 tools from 2 MCP servers")
    finally:
        proc.stdin.close()
        try:
            proc.wait(timeout=6)
        except subprocess.TimeoutExpired:
            proc.terminate()
            proc.wait(6)
        reader.join(timeout=2)
        if not reader.is_alive():
            proc.stdout.close()


def test():
    unpack()
    version = json.loads((tests.parent / "package.json").read_text(encoding="utf-8"))["version"]
    assert (runtime / "VERSION").read_text(encoding="ascii") == version
    assert (runtime / "research-switch-LICENSE.txt").read_bytes() == (tests.parent / "LICENSE").read_bytes()
    assert (runtime / "THIRD-PARTY-NOTICES.txt").read_bytes() == (
        tests.parent / "THIRD-PARTY-NOTICES.txt"
    ).read_bytes()
    for folder in [previous, local / "io.github.sraconni.codex-tavily-pool" / "data"]:
        folder.mkdir(parents=True)
        (folder / "pool.dpapi").write_bytes(b"must not be accessed or modified")
    assert (runtime / "migration.py").is_file()
    assert not (runtime / "market.py").exists()
    for provider, count in [("tavily", 5), ("exa", 2)]:
        handshake = call("test", provider)
        assert not handshake["active"] and handshake["message"] == f"{count}/{count}"
        assert not config.exists() and not prefs.exists()
        assert "snippet" not in handshake
    passed("both embedded MCP servers handshake without keys or configuration writes")
    if "--smoke" in sys.argv:
        return

    for existing in (False, True):
        if existing:
            config.write_bytes(b"")
        call("install", "tavily")
        call("install", "exa")
        call("uninstall", "tavily")
        assert set(cfg()["mcp_servers"]) == {"exa_local"}
        call("uninstall", "exa")
        assert config.exists() == existing
        if existing:
            assert not config.read_bytes().strip()
    passed("last removal distinguishes an app-created profile from a user's empty config")
    base = (
        b'\xef\xbb\xbf# keep user comment\r\ncli_auth_credentials_store = "file"\r\n'
        b"check_for_update_on_startup = false\r\n[analytics]\r\nenabled = false\r\n"
    )
    config.write_bytes(base)
    call("offline", "exa", fail=True)
    original = call("offline")
    assert len(original["present"]) == 6 and not original["requires"] and not original["current"]
    assert config.read_bytes() == base and not prefs.exists()
    call("remove-skills")
    assert not any((codex / "skills").glob("tavily-*"))
    passed("official Tavily skills can be installed independently and removed with their reference folders")
    stale = call("inspect")["review"]
    config.write_bytes(base + b"# external edit\r\n")
    call("install", review=stale, fail=True)
    assert b"external edit" in config.read_bytes()
    config.write_bytes(base)
    call("install", "tavily")
    first = config.read_bytes()
    call("install", "tavily")
    assert config.read_bytes() == first and not prefs.exists()
    assert set(cfg()["mcp_servers"]) == {"tavily_local"}
    call("install", "exa")
    assert set(cfg()["mcp_servers"]) == {"tavily_local", "exa_local"}
    for provider in ("tavily", "exa"):
        entry = cfg()["mcp_servers"][f"{provider}_local"]
        assert entry["args"][-2:] == ["--provider", provider]
        assert "env" not in entry
        assert call("inspect", provider)["preference"] == "auto"
    assert not prefs.exists()
    assert config.read_bytes().startswith(b"\xef\xbb\xbf# keep user comment")
    passed("independent registrations, stale preview protection and repeatable installation")

    prefs.write_bytes("个人设置\r\n".encode())
    before = prefs.read_bytes()
    call("preference-on", "tavily")
    assert call("inspect", "exa")["preference"] == "tavily"
    call("preference-on", "exa")
    assert call("inspect", "tavily")["preference"] == "exa"
    assert prefs.read_bytes().count(b"research-switch:search begin") == 1
    assert b"tavily_local" not in prefs.read_bytes()
    original = prefs.read_bytes()
    prefs.write_bytes(original.replace(b"prefer Exa", b"prefer manual"))
    call("preference-off", "exa", fail=True)
    assert b"prefer manual" in prefs.read_bytes()
    prefs.write_bytes(original)
    call("preference-off", "exa")
    assert prefs.read_bytes() == before
    override = codex / "AGENTS.override.md"
    reviewed = call("inspect")["review"]
    override.write_bytes(b"Personal instructions")
    status = call("inspect")
    assert status["ruleOverride"] and status["ruleConflict"]
    call("preference-on", review=reviewed, fail=True)
    call("preference-on", fail=True)
    assert prefs.read_bytes() == before
    override.write_bytes(b" \r\n")
    call("preference-on")
    override.write_bytes(b"My temporary override")
    call("preference-off")
    assert prefs.read_bytes() == before and override.read_bytes() == b"My temporary override"
    override.unlink()
    passed("Codex user overrides block new preferences and preserve reversible changes")
    prefs.write_bytes(b"My preference: use tavily_local")
    call("preference-on", "exa", fail=True)
    assert prefs.read_bytes() == b"My preference: use tavily_local"
    prefs.write_bytes(before)
    passed("one optional search rule, original line endings, manually edited and personal rules preserved")

    shared = home / ".agents/skills/providers/custom-folder"
    shared.mkdir(parents=True)
    (shared / "SKILL.md").write_text("---\nname: rs-exa-search\n---\n", encoding="utf-8")
    assert "rs-exa-search" in call("inspect", "exa")["skillConflicts"]
    call("offline", "exa", fail=True)
    (shared / "SKILL.md").unlink()
    preexisting = codex / "skills/tavily-list"
    preexisting.mkdir(parents=True)
    for provider in ("tavily", "exa"):
        status = call("github" if "--download" in sys.argv else "offline", provider)
        assert status["owned"] and not status["modified"] and not status["needsUpdate"]
        for name in status["names"]:
            folder = codex / "skills" / name
            assert (folder / "LICENSE").stat().st_size > 200
            if provider == "tavily":
                assert (folder / "LICENSE").read_bytes() == (runtime / "Tavily-Skills-LICENSE.txt").read_bytes()
                continue
            body = (folder / "SKILL.md").read_text(encoding="utf-8")
            required = set(status["requires"][name])
            assert required and required == {tool for tool in status["tools"] if tool in body}
            assert status["local"] in body
            assert "Bash(" not in body and "tvly " not in body and "EXA_API_KEY" not in body
    with zipfile.ZipFile(tests.parent / "vendor/skills.zip") as upstream:
        markdown = {
            path.split("/", 3)[3]: upstream.read(path)
            for path in upstream.namelist() if "/skills/" in path and path.endswith(".md")
        }
    assert sum(name.endswith("/SKILL.md") for name in markdown) == 6
    assert sum("/references/" in name for name in markdown) == 11
    for name, content in markdown.items():
        assert (codex / "skills" / name).read_bytes() == content, name
    passed("six original Tavily SKILL.md files and eleven references match upstream byte for byte")
    ref = codex / "skills/tavily-search/references/crawl.md"
    original = ref.read_bytes()
    ref.write_bytes(original + b"personal notes")
    assert call("inspect")["modified"]
    call("update-skills", fail=True)
    call("remove-skills", fail=True)
    assert ref.read_bytes() == original + b"personal notes"
    ref.unlink()
    assert call("inspect")["needsUpdate"]
    call("update-skills")
    assert ref.read_bytes() == original and not call("inspect")["needsUpdate"]
    prior_config = config.read_bytes()
    skill_path = (codex / "skills/tavily-list/SKILL.md").as_posix()
    disabled = (
        '[[skills.config]]\nname="tavily-sdk"\nenabled=false\n'
        '[[skills.config]]\nname="tavily-sdk"\nenabled=true\n'
        f'[[skills.config]]\npath="{skill_path}"\nenabled=false\n'
    ).encode("utf-8")
    config.write_bytes(prior_config + b"\n" + disabled)
    assert call("inspect")["disabledSkills"] == ["tavily-list"]
    assert call("inspect", "exa")["disabledSkills"] == []
    assert config.read_bytes() == prior_config + b"\n" + disabled
    config.write_bytes(prior_config)
    passed("reference file protection and user skill selectors by name and path")
    other = codex / "skills/rs-exa-search/SKILL.md"
    known = other.read_bytes()
    other.write_bytes(known + b"local edit")
    assert call("inspect", "exa")["modified"]
    call("update-skills", "exa", fail=True)
    call("remove-skills", "exa", fail=True)
    assert other.read_bytes() == known + b"local edit"
    other.unlink()
    assert call("inspect", "exa")["needsUpdate"]
    call("update-skills", "exa")
    assert other.read_bytes() == known
    passed("shared directory collision, six Tavily and one Exa managed skill, repair and edit protection")
    if "--codex" in sys.argv:
        app_inventory()

    call("preference-on", "tavily")
    call("uninstall", "exa")
    assert call("inspect")["current"] and call("inspect")["preference"] == "tavily"
    assert set(cfg()["mcp_servers"]) == {"tavily_local"}
    assert other.read_bytes() == known
    (shared / "SKILL.md").write_bytes(b"---\nname: rs-exa-search\n---\n")
    assert call("inspect", "exa")["skillConflicts"] == ["rs-exa-search"]
    call("remove-skills", "exa")
    assert (shared / "SKILL.md").read_bytes() == b"---\nname: rs-exa-search\n---\n"
    assert not other.parent.exists()
    call("uninstall")
    call("remove-skills")
    assert not other.exists() and prefs.read_bytes() == before
    assert preexisting.is_dir() and not list(preexisting.iterdir())
    assert not cfg().get("mcp_servers")
    assert cfg()["analytics"] == {"enabled": False}
    passed("independent uninstall, unrelated configuration and preference retained")

    for provider, extra in [
        ("tavily", b'[mcp_servers.tavily_local]\ncommand="old.exe"\n'),
        ("tavily", b'[mcp_servers.exa_local]\ncommand="tavily.exe"\n'),
        ("tavily", b'[plugins."app-69f271663a288191ac98f46bed7cb032@openai-curated-remote"]\nenabled=true\n'),
        ("exa", b'[mcp_servers.vendor]\nurl="https://mcp.exa.ai/mcp"\n'),
        ("exa", b'[mcp_servers.exa_local]\ncommand="custom"\n'),
    ]:
        config.write_bytes(base + extra)
        call("install", provider, fail=True)
        call("uninstall", provider, fail=True)
        assert config.read_bytes() == base + extra
    config.write_bytes(base)
    call("install", "tavily")
    contaminated = config.read_bytes().replace(b"startup_timeout_sec = 20", b"startup_timeout_sec = 45")
    config.write_bytes(contaminated)
    assert call("inspect")["custom"]
    call("uninstall", fail=True)
    assert config.read_bytes() == contaminated
    passed("external providers, plugins, CC Switch style edits and foreign registrations not overwritten")
    subprocess.run(
        [str(runtime / "python.exe"), "-I", "-B", str(tests / "lifecycle.py")],
        cwd=runtime,
        env=env,
        timeout=60,
        check=True,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    passed("handshake rollback, concurrent edits, profile boundaries and encrypted vault interoperability")
    for folder in [previous, local / "io.github.sraconni.codex-tavily-pool" / "data"]:
        assert (folder / "pool.dpapi").read_bytes() == b"must not be accessed or modified"
    passed("no migration or cleanup without consent")
    # Extract a separate copy so upgrade checks run entirely in the fake profile.
    sandbox = home / "research-switch-sandbox"
    upgrade_dir = sandbox / identifier / "runtime" / runtime.name
    with zipfile.ZipFile(home / "payload.zip") as bundle:
        bundle.extractall(upgrade_dir)
    subprocess.run(
        [str(upgrade_dir / "python.exe"), "-I", "-B", str(tests / "relocation.py")],
        cwd=upgrade_dir,
        env=dict(env, CODEX_HOME=str(sandbox / ".codex"), LOCALAPPDATA=str(sandbox)),
        timeout=60,
        check=True,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    passed("1.0.x upgrade, rollback, crash recovery and retention of the original data")


try:
    test()
finally:
    profile.cleanup()
