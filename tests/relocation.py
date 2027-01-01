"""Exercise the packaged 1.0.x upgrade on fake Windows credentials and profiles."""

import base64
import json
import os
import sqlite3
import time
from contextlib import ExitStack, closing, contextmanager
from pathlib import Path

import github
import local_files
import manage
import migration as m
import server

home = Path.home()
sandbox = Path(os.environ["LOCALAPPDATA"])
assert home.name.startswith("integration-")
assert home.parent == Path(__file__).resolve().parents[1] / "build" / "tests"
assert server.APP_DIR.parent == sandbox == home / "research-switch-sandbox"
assert m.SOURCE.parent.parent == sandbox
assert Path(os.environ["CODEX_HOME"]) == sandbox / ".codex"
profile = manage.Profile("tavily")
assert profile.home == sandbox / ".codex"
profile.home.mkdir()
m.SOURCE.mkdir(parents=True)
old = m.SOURCE
new = profile.root


@contextmanager
def refuses():
    try:
        yield
    except local_files.Issue:
        return
    raise AssertionError("Expected the upgrade to stop safely")


def act(name="upgrade", who=profile):
    return who.run(name, who.inspect()["review"])


def save(name, data):
    (old / name).write_bytes(local_files.encrypt(data))


def snapshot():
    return {p: p.read_bytes() for p in m.OLD_APP.rglob("*") if p.is_file()}


assert profile.inspect()["upgrade"] == ""
pool = "d" * 24
fake = ["tvly-synthetic-offline-" + str(i) for i in range(3)]
first, disabled, last = "a" * 32, "b" * 32, pool + "02"
future = int(time.time()) + 1800
base = dict(id=pool, tokens=[fake[0], fake[2]])
save(m.VAULT, base)
v0 = json.loads(server.protect(m.vault()[0], True))
assert [k["name"] for k in v0["manager"]] == ["密钥 01", "密钥 02"]
assert all(len(k["rid"]) == 32 for k in v0["manager"])
save(m.VAULT, dict(
    **base, version=1, manager=[
        dict(rid=first, name="保留名称", disabled=None),
        dict(rid=disabled, name="停用", disabled=fake[1], held=[4, 5, 6, 7, 8],
             until=future, reason="rate limit"),
        dict(rid=last, name="Short record", disabled=None),
    ],
))
save(m.CACHE, dict(
    Items={last: dict(Time=123, Status="有效", Cap=1234), "deleted": {}}, Sent=[100], HoldUntil=101,
))
save(m.GUIDES, dict(home=str(profile.home), commit=github.PIN, version=github.VERSION, files={
    "../unrelated.txt": "d" * 64,
}))
with refuses():
    act()
assert not (new / m.VAULT).exists()
guides = profile.skills.upstream()
for name, body in guides.items():
    path = profile.skills.folder / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(body)
save(m.GUIDES, dict(
    home=str(profile.home), commit=github.PIN, version=github.VERSION,
    files={k: local_files.digest(v) for k, v in guides.items()},
))
with closing(sqlite3.connect(old / m.DB)) as conn:
    conn.executescript("""
        CREATE TABLE counts(pool,channel,slot,calls);
        CREATE TABLE turns(pool,channel,position);
        CREATE TABLE pauses(pool,slot,until,tag);
    """)
    conn.executemany("INSERT INTO counts VALUES(?,?,?,?)", [
        (pool, "search", 0, 9), (pool, "search", 1, 14), (pool, "research", 1, 12),
        ("retired", "search", 0, 99),
    ])
    conn.execute("INSERT INTO turns VALUES(?,?,?)", (pool, "search", 1))
    conn.executemany("INSERT INTO pauses VALUES(?,?,?,?)", [
        (pool, 0, future, "individual limit"), (pool, -1, future, "service unavailable"),
    ])
    conn.commit()

exe_dir = m.OLD_APP / "runtime" / ("B" * 20)
exe_dir.mkdir(parents=True)
(exe_dir / "python.exe").write_bytes(b"old interpreter must never run")
(exe_dir / "server.py").write_bytes(b"old server must never run")
addition = ("\n\n" + m.OLD_RULE).encode()
record = dict(home=str(profile.home), runtime=exe_dir.name, had_config=True, had_agents=True,
              addition=base64.b64encode(addition).decode())
save(m.MCP, record)
original = b"# User text\r\n"
agent = original + addition.replace(b"\n", b"\r\n")
profile.agent.write_bytes(agent)
config = (
    "\ufeff# User config\nmodel = 'sample'\n[mcp_servers.other]\ncommand = 'user-tool'\n"
    "[mcp_servers.tavily_local]\n"
    f"command = '{exe_dir.as_posix()}/python.exe'\n"
    f"args = ['-I', '-B', '-u', '{exe_dir.as_posix()}/server.py']\n"
    "enabled = true\nstartup_timeout_sec = 20\ntool_timeout_sec = 310\n"
).encode()
profile.config.write_bytes(config)
exa = manage.Profile("exa")
assert exa.inspect()["upgrade"] == ""
with refuses():
    act(who=exa)
exa.root.mkdir(parents=True)
(exa.root / m.VAULT).write_bytes(b"Independent Exa vault")

# No reads of previous DPAPI bytes until consent, no implicit merge.
vault = (old / m.VAULT).read_bytes()
(old / m.VAULT).write_bytes(b"not a vault")
stale = profile.inspect()
assert stale["upgrade"] == "available"
with refuses():
    act()
(old / m.VAULT).write_bytes(vault)
with refuses():
    profile.run("upgrade", stale["review"])
new.mkdir(exist_ok=True)
(new / m.VAULT).write_bytes(b"independent")
assert profile.inspect()["upgrade"] == "conflict"
with refuses():
    act()
assert (new / m.VAULT).read_bytes() == b"independent"
(new / m.VAULT).unlink()
profile.config.write_bytes(config.replace(b"user-tool", b"external").replace(b"310", b"350"))
with refuses():
    act()
profile.config.write_bytes(config)
cache_backup = (old / m.CACHE).read_bytes()
save(m.CACHE, dict(Items={first: dict(Time=1, Status="invalid")}, Sent=[], HoldUntil=0))
with refuses():
    act()
(old / m.CACHE).write_bytes(cache_backup)
with m.guard_old_app(), refuses():
    act()
with (old / m.VAULT).open("r+b"), refuses():
    act()
assert not list(new.iterdir())
assert not m.JOURNAL.exists()

# Crash between durable writes: only clean up verified outputs, never a new user's file.
staged = local_files.encrypt({"staging": True})
pending = dict(home=str(profile.home), owner="upgrade", before=m.digest(config), after="e" * 64,
               outputs={"vault": m.digest(staged), "stats": "a" * 64})
m.JOURNAL.write_bytes(local_files.encrypt(pending))
(new / m.VAULT).write_bytes(b"unrelated")
assert profile.inspect()["upgrade"] == "resume"
with refuses():
    act()
assert (new / m.VAULT).read_bytes() == b"unrelated"
(new / m.VAULT).write_bytes(staged)
assert act()["message"] == "upgrade-reset"
assert not m.JOURNAL.exists() and not list(new.iterdir())

# A disabled registration stays disabled. User-authored preferences aren't adopted.
manual = b"Prefer tavily_local only when explicitly requested."
with ExitStack() as handles:
    staged = {}
    disabled_config = config.replace(b"enabled = true", b"enabled = false")
    trial = m.legacy_config(profile, m.manifest(), disabled_config, manual, staged, handles)
    assert not local_files.cfg(trial).unwrap()["mcp_servers"]["tavily_local"]["enabled"]
    assert "preference" not in staged
before = snapshot()
real_test = profile.test
checks = []


def fail_second_handshake():
    checks.append(1)
    if len(checks) == 2:
        raise m.Issue("Simulated failed handshake")
    return real_test()


profile.test = fail_second_handshake
with refuses():
    act()
assert len(checks) == 2
assert not m.JOURNAL.exists() and not list(new.iterdir()) and not profile.pref_file.exists()
assert profile.config.read_bytes() == config and profile.agent.read_bytes() == agent
assert snapshot() == before
profile.test = real_test
result = act()
assert result["upgrade"] == "" and result["message"] == "upgraded"
assert result["managed"] and result["current"] and not result["custom"]
assert result["prefOwned"] and result["preference"] == "tavily"
assert result["owned"] and len(result["present"]) == 6 and not result["modified"]
assert not result["needsUpdate"] and not result["requires"] and not result["missing"]
assert profile.agent.read_bytes() == agent and snapshot() == before
assert all((profile.skills.folder / k).read_bytes() == v for k, v in guides.items())
assert profile.config.read_bytes().startswith(b"\xef\xbb\xbf# User config")
doc = local_files.cfg(profile.config.read_bytes()).unwrap()
assert doc["mcp_servers"]["tavily_local"] == profile.command()
assert doc["mcp_servers"]["other"] == dict(command="user-tool")
assert (exa.root / m.VAULT).read_bytes() == b"Independent Exa vault"
assert not m.JOURNAL.exists()
assert not any(k in json.dumps(result) for k in fake)
assert not any(k.encode() in p.read_bytes() for k in fake for p in new.iterdir())
with refuses():
    act()
vault = server.load_vault("tavily")
assert vault["tokens"] == base["tokens"]
assert vault["manager"][0]["name"] == "保留名称"
assert vault["manager"][1]["disabled"] == fake[1]
last_id = vault["manager"][2]["rid"]
assert len(last_id) == 32 and last_id != last
cache = json.loads(server.protect((new / m.CACHE).read_bytes(), True))
assert list(cache["Items"]) == [last_id] and cache["Items"][last_id]["Cap"] == 1234
assert cache["HoldUntil"] == 101 and cache["Sent"] == [100]
router = server.local_router()
assert router.pauses.stats("search", 2) == {"cursor": 2, "attempts": [9, 14]}
assert router.pauses.stats("research", 2)["attempts"] == [0, 12]
assert router.pauses.paused(0) and router.pauses.paused(-1)
router.pauses.close()
with closing(sqlite3.connect(new / m.DB)) as db:
    assert dict(db.execute("SELECT channel,calls FROM counts WHERE rid=?", (disabled,))) == dict(
        zip(m.CHANNELS, [4, 5, 6, 7, 8])
    )
    assert db.execute("SELECT until FROM pauses WHERE rid=?", (disabled,)).fetchone() == (future,)

# Both the imported legacy block and an explicit subsequent preference change are reversible.
act("install", exa)
act("preference-on", exa)
assert exa.inspect()["preference"] == "exa" and m.OLD_RULE.encode() not in profile.agent.read_bytes()
exa_prefs = profile.agent.read_bytes()
receipt = profile.skills.receipt
managed = local_files.state(receipt.read_bytes(), profile.home, profile.skills.owner)

# An earlier trial tagged intact official installs as legacy. Reading
# that receipt must neither propose a conversion nor rewrite the files.
receipt.write_bytes(local_files.encrypt(dict(managed, legacy=True)))
assert not profile.inspect()["needsUpdate"]
assert all((profile.skills.folder / k).read_bytes() == v for k, v in guides.items())

# A user who opted into the short trial guides can restore the originals
# through the usual confirmed repair, without touching the Exa preference.
trial = {k: v for k, v in guides.items() if "/references/" not in k}
for name in guides:
    path = profile.skills.folder / name
    if name not in trial:
        path.unlink()
    elif name.endswith("/SKILL.md"):
        trial[name] = b"short local MCP guide"
        path.write_bytes(trial[name])
receipt.write_bytes(local_files.encrypt(dict(managed, files={
    k: local_files.digest(v) for k, v in trial.items()
})))
assert profile.inspect()["needsUpdate"]
assert (profile.skills.folder / "tavily-search/SKILL.md").read_bytes() == b"short local MCP guide"
act("update-skills")
assert not profile.inspect()["needsUpdate"]
assert all((profile.skills.folder / k).read_bytes() == v for k, v in guides.items())

# Preserve the original commit if 1.0.1 installed a newer GitHub snapshot.
revision = "a" * 40
custom = dict(guides)
ref = "tavily-search/references/map.md"
custom[ref] += b"\nA different upstream revision."
custom_path = profile.skills.folder / ref
custom_path.write_bytes(custom[ref])
receipt.write_bytes(local_files.encrypt(dict(managed, revision=revision, files={
    k: local_files.digest(v) for k, v in custom.items()
})))
assert not profile.inspect()["needsUpdate"]
custom_path.unlink()
assert profile.inspect()["repairFromGithub"] and profile.inspect()["needsUpdate"]
fetch = github.snapshot
try:
    github.snapshot = lambda *_: (github.VERSION, guides)
    with refuses():
        act("update-skills")
    assert not custom_path.exists()

    def matching_snapshot(commit, baseline):
        assert commit == revision and baseline == guides
        return github.VERSION, custom

    github.snapshot = matching_snapshot
    act("update-skills")
    assert custom_path.read_bytes() == custom[ref]
    assert not profile.inspect()["needsUpdate"]
finally:
    github.snapshot = fetch
assert profile.agent.read_bytes() == exa_prefs
act("preference-off", exa)
assert profile.agent.read_bytes() == original
act("remove-skills")
act("uninstall")
assert profile.inspect()["upgrade"] == "" and not profile.inspect()["managed"]
assert snapshot() == before and exa.inspect()["current"]
