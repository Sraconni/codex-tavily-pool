"""Opt-in upgrade of codex-tavily-pool 1.0.x. Never launch the old runtime.

The original profile remains a backup. Only a matching, receipt-backed
tavily_local registration is repointed. Existing guides and AGENTS.md stay
byte-identical until their owner explicitly updates or removes them.
"""

import base64
import ctypes as ct
import json
import math
import re
import shutil
import sqlite3
import stat
import tempfile
import uuid
from contextlib import ExitStack, closing, contextmanager
from ctypes import wintypes as wt
from pathlib import Path

import server
from local_files import Issue, cfg, check, commit, digest, dump, encrypt, put, read, safe, state

OLD_APP = server.APP_DIR.parent / "io.github.sraconni.codex-tavily-pool"
SOURCE = OLD_APP / "data"
DB = "health.sqlite3"
CACHE = "manager-usage.dpapi"
VAULT = "pool.dpapi"
MCP = "mcp-install.dpapi"
GUIDES = "github-skills.dpapi"
MARKER = "upgrade-1.done"
JOURNAL = server.DATA / ".tavily-upgrade.dpapi"
INPUTS = (VAULT, CACHE, MCP, GUIDES, DB, DB + "-wal", DB + "-journal", DB + "-shm")
CHANNELS = ("search", "extract", "map", "crawl", "research")
INVALID = "旧版数据无法验证，请用原 Windows 账户检查旧版密钥库。"
BUSY = "请退出旧版管理器和 Codex 后重试。"
CONFLICT = "新版已有 Tavily 数据，未覆盖。"
CHANGED = "旧版文件或配置已变化，请刷新后重试。"
PROFILE = "旧版连接或 Skills 与安装记录不符，请检查原 Codex 配置。"
OLD_RULE = (
    "<!-- tavily-key-manager begin -->\n"
    "## Tavily 联网搜索偏好\n"
    "- 用户指定工具时遵循用户要求。其他联网查询优先用本机 MCP 服务 \x60tavily_local\x60 和相关 Skills。\n"
    "- 若工具不存在、连接失败或返回 TAVILY_UNAVAILABLE，且用户未限定仅用 Tavily，请改用 Codex 内置搜索。不要重发已提交的研究任务。\n"
    "<!-- tavily-key-manager end -->\n"
)


def manifest():
    """Metadata only: don't open a credential file before the user opts in."""
    safe(OLD_APP)
    safe(SOURCE)
    result = {}
    for name in INPUTS:
        path = SOURCE / name
        try:
            info = path.lstat()
        except FileNotFoundError:
            continue
        check(
            stat.S_ISREG(info.st_mode)
            and not info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT
            and info.st_nlink == 1,
            INVALID,
        )
        result[name] = (info.st_size, info.st_mtime_ns, info.st_ino)
    return result


def preview(profile):
    if profile.provider != "tavily":
        return "", None
    try:
        if (profile.root / MARKER).exists():
            return "", None
        if JOURNAL.exists():
            return "resume", digest(read(JOURNAL))
        if not OLD_APP.exists():
            return "", None
        files = manifest()
        if not {VAULT, MCP, GUIDES}.intersection(files):
            return "", None
        if profile.root.exists() and any(profile.root.iterdir()):
            return "conflict", None
        return "available", files
    except (Issue, OSError, ValueError):
        return "invalid", None


@contextmanager
def guard_old_app():
    # This is the original release's mutex, scoped to the current session.
    kernel = ct.WinDLL("kernel32", use_last_error=True)
    create = kernel.CreateMutexW
    create.argtypes = [ct.c_void_p, wt.BOOL, wt.LPCWSTR]
    create.restype = wt.HANDLE
    kernel.CloseHandle.argtypes = [wt.HANDLE]
    isolated = server.APP_DIR.parent.name == "research-switch-sandbox"
    name = "Sandbox" if isolated else "1"
    handle = create(None, False, "Local\\TavilyCodex.KeyDesk." + name)
    err = ct.get_last_error()
    check(handle, BUSY)
    try:
        check(err != 183, BUSY)
        yield
    finally:
        kernel.CloseHandle(handle)


@contextmanager
def reserve(path, executable=False):
    # Share reads only. An exclusive handle to the previous interpreter
    # prevents an old Codex process from writing counters during the switch.
    kernel = ct.WinDLL("kernel32", use_last_error=True)
    create = kernel.CreateFileW
    create.argtypes = [wt.LPCWSTR, wt.DWORD, wt.DWORD, ct.c_void_p, wt.DWORD, wt.DWORD, wt.HANDLE]
    create.restype = wt.HANDLE
    kernel.CloseHandle.argtypes = [wt.HANDLE]
    access, share = (0x40000000, 0) if executable else (0x80000000, 1)
    handle = create(str(safe(path)), access, share, None, 3, 0x00200000, None)
    check(handle != wt.HANDLE(-1).value, BUSY)
    try:
        yield
    finally:
        kernel.CloseHandle(handle)


def decode(name):
    try:
        obj = json.loads(server.protect(read(SOURCE / name), True))
        check(isinstance(obj, dict), INVALID)
        return obj
    except (OSError, TypeError, ValueError) as error:
        raise Issue(INVALID) from error


def vault():
    old = decode(VAULT)
    pool = old.get("id")
    check(isinstance(pool, str) and re.fullmatch("[a-f0-9]{24}", pool), INVALID)
    tokens = old.get("tokens")
    rows = old.get("manager")
    version = old.get("version", 0)
    check(version in (0, 1) and "provider" not in old and isinstance(tokens, list), INVALID)
    if rows is None and not version:
        rows = [dict(rid=pool + f"{i:02x}", name=f"密钥 {i + 1:02}") for i in range(len(tokens))]
    check(isinstance(rows, list) and len(tokens) <= len(rows) <= 64, INVALID)
    new, live, ids, held, keys = [], [], {}, {}, set()
    for row in rows:
        check(isinstance(row, dict), INVALID)
        name, rid, disabled = row.get("name"), row.get("rid"), row.get("disabled")
        check(isinstance(rid, str) and re.fullmatch("[a-f0-9]{26,32}", rid) and rid not in ids, INVALID)
        check(
            isinstance(name, str) and name.strip() and len(name.encode("utf-16-le")) <= 56
            and not re.search("[\x00-\x1f\x7f-\x9f]", name) and "tvly-" not in name.lower(),
            INVALID,
        )
        uid = rid if len(rid) == 32 else uuid.uuid4().hex
        ids[rid] = uid
        if disabled is None:
            check(len(live) < len(tokens), INVALID)
            token = tokens[len(live)]
            live.append(uid)
        else:
            token = disabled
            counts = row.get("held")
            held[uid] = (counts if counts is not None else [0] * 5, row.get("until", 0), row.get("reason"))
        check(isinstance(token, str) and re.fullmatch("tvly-[A-Za-z0-9_.-]{16,200}", token) and token not in keys, INVALID)
        keys.add(token)
        new.append(dict(rid=uid, name=name, team="", disabled=disabled))
    check(len(live) == len(tokens) and len(set(ids.values())) == len(ids), INVALID)
    data = dict(provider="tavily", version=1, id=pool, tokens=tokens, manager=new)
    encrypted = encrypt(data)
    check(json.loads(server.protect(encrypted, True)) == data, INVALID)
    return encrypted, pool, ids, live, held


def cache(ids):
    data = decode(CACHE)
    items = data.get("Items")
    def timestamp(value):
        return type(value) is int and -(2**63) <= value < 2**63

    check(
        isinstance(items, dict) and isinstance(data.get("Sent"), list)
        and timestamp(data.get("HoldUntil")) and all(map(timestamp, data["Sent"])),
        INVALID,
    )
    check(all(isinstance(k, str) and isinstance(v, dict) for k, v in items.items()), INVALID)
    # Ignore cache entries for keys already deleted in the old manager.
    data["Items"] = {ids[rid]: meter for rid, meter in items.items() if rid in ids}
    statuses = {"有效", "无效", "无权限", "额度受限", "请求受限", "服务异常", "超时", "网络异常", "响应异常"}
    for meter in data["Items"].values():
        check(meter.get("Status") in statuses and timestamp(meter.get("Time", 0)), INVALID)
        check(meter.get("Plan") is None or isinstance(meter["Plan"], str), INVALID)
        for key in ("Used", "Cap", "PlanUsed", "PlanCap", "ExtraUsed", "ExtraCap"):
            value = meter.get(key)
            check(value is None or (type(value) in (int, float) and math.isfinite(value)), INVALID)
    return encrypt(data)


def build_stats(tmp, files, pool, live, held):
    """Read a private SQLite snapshot including WAL frames, never the source DB."""
    target = tmp / "new.sqlite3"
    with closing(sqlite3.connect(target)) as db:
        db.executescript((server.HERE / "health.sql").read_text(encoding="utf8"))

        def add_count(channel, rid, calls):
            check(channel in CHANNELS and type(calls) is int and 0 <= calls < 2**63, INVALID)
            if calls:
                db.execute("INSERT INTO counts VALUES(?,?,?,?)", (pool, channel, rid, calls))

        def add_pause(rid, until, reason):
            check(isinstance(until, (float, int)) and math.isfinite(until), INVALID)
            if until > 0:
                check(isinstance(reason, str) and len(reason) < 64, INVALID)
                db.execute("INSERT INTO pauses VALUES(?,?,?,?)", (pool, rid, until, reason))

        for rid, (counts, until, reason) in held.items():
            check(isinstance(counts, list) and len(counts) == len(CHANNELS), INVALID)
            for channel, count in zip(CHANNELS, counts):
                add_count(channel, rid, count)
            add_pause(rid, until, reason or "cooldown")
        if DB in files:
            for filename in (DB, DB + "-wal", DB + "-journal"):
                if filename in files:
                    shutil.copyfile(SOURCE / filename, tmp / filename)
            with closing(sqlite3.connect((tmp / DB).as_uri() + "?mode=rw", uri=True, timeout=0)) as src:
                src.execute("PRAGMA trusted_schema=OFF")
                check(src.execute("PRAGMA quick_check").fetchall() == [("ok",)], INVALID)
                tables = dict(src.execute("SELECT name,type FROM sqlite_schema"))
                check(all(tables.get(t) == "table" for t in ("turns", "pauses", "counts")), INVALID)
                for channel, slot, count in src.execute("SELECT channel,slot,calls FROM counts WHERE pool=?", (pool,)):
                    check(type(slot) is int and 0 <= slot < len(live), INVALID)
                    add_count(channel, live[slot], count)
                for channel, pos in src.execute("SELECT channel,position FROM turns WHERE pool=?", (pool,)):
                    check(channel in CHANNELS and type(pos) is int and pos >= 0, INVALID)
                    if live:
                        db.execute("INSERT INTO turns VALUES(?,?,?)", (pool, channel, live[pos % len(live)]))
                for slot, until, tag in src.execute("SELECT slot,until,tag FROM pauses WHERE pool=?", (pool,)):
                    check(type(slot) is int and -1 <= slot < len(live), INVALID)
                    add_pause("*" if slot == -1 else live[slot], until, tag)
        db.commit()
        check(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)], INVALID)
    return read(target)



def legacy_config(profile, files, raw, agent, outputs, stack):
    if MCP not in files:
        return raw
    rec = decode(MCP)
    runtime = rec.get("runtime")
    check(
        rec.get("home") == str(profile.home) and isinstance(runtime, str)
        and re.fullmatch(r"[0-9A-F]{20}(?:-[1-5])?", runtime)
        and type(rec.get("had_config")) is bool and type(rec.get("had_agents")) is bool,
        PROFILE,
    )
    doc = cfg(raw)
    before = doc.unwrap()
    old = before.get("mcp_servers", {}).get(profile.local)
    if old is None:
        return raw
    folder = safe(OLD_APP / "runtime" / runtime)
    exe = folder / "python.exe"
    check(isinstance(old, dict) and type(old.get("enabled")) is bool, PROFILE)
    expected = dict(
        command=exe.as_posix(),
        args=["-I", "-B", "-u", (folder / "server.py").as_posix()],
        enabled=old["enabled"],
        startup_timeout_sec=20,
        tool_timeout_sec=310,
    )
    check(old == expected, PROFILE)
    if exe.exists():
        stack.enter_context(reserve(exe, executable=True))
    profile.test()
    current = dict(profile.command(), enabled=old["enabled"])
    entry = doc["mcp_servers"][profile.local]
    for key in ("command", "args"):
        entry[key] = current[key]
    after = dump(doc, raw)
    check(profile.unrelated(before) == profile.unrelated(cfg(after).unwrap()), CHANGED)
    outputs["mcp"] = encrypt(dict(
        home=str(profile.home), owner=profile.local, entry=current, had_config=rec["had_config"],
    ))
    # An external or edited preference stays external, including an override.
    if rec.get("addition") and agent and not profile.pref_file.exists():
        addition = base64.b64decode(rec["addition"], validate=True)
        if addition in (OLD_RULE.encode(), ("\n\n" + OLD_RULE).encode()):
            for separator in ("\n", "\r\n"):
                candidate = addition.replace(b"\n", separator.encode())
                if agent.count(candidate) == 1 and agent.count(b"<!-- tavily-key-manager begin -->") == 1:
                    outputs["preference"] = encrypt(dict(
                        home=str(profile.home), owner="preference", provider="tavily",
                        had_agent=rec["had_agents"], legacy=True,
                        gap=separator * 2 if addition.startswith(b"\n\n") else "",
                    ))
                    break
    return after


def skills_receipt(profile):
    rec = decode(GUIDES)
    files = rec.get("files")
    skills = profile.skills
    check(
        rec.get("home") == str(profile.home) and not rec.get("cleanup")
        and isinstance(files, dict) and files
        and isinstance(rec.get("commit"), str) and re.fullmatch("[a-f0-9]{40}", rec["commit"])
        and isinstance(rec.get("version"), str) and re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", rec["version"]),
        PROFILE,
    )
    check({name + "/SKILL.md" for name in skills.names} <= files.keys(), PROFILE)
    for name, checksum in files.items():
        check(isinstance(checksum, str) and re.fullmatch("[a-f0-9]{64}", checksum), PROFILE)
        skills.path(name)  # The old manifest may include reference pages.
    return encrypt(dict(
        home=str(profile.home), owner=skills.owner, revision=rec["commit"],
        version=rec["version"], files=files, created=[],
    ))


def destinations(profile):
    return {
        "vault": profile.root / VAULT, "stats": profile.root / DB, "cache": profile.root / CACHE,
        "mcp": profile.receipt, "skills": profile.skills.receipt, "preference": profile.pref_file,
    }


def fingerprint(data):
    return digest(data) if data is not None else None


def resume(profile):
    """Finish a verified switch or undo only our own interrupted, staged writes."""
    pending = read(JOURNAL)
    plan = state(pending, profile.home, "upgrade")
    paths = destinations(profile)
    files = plan.get("outputs")
    check(isinstance(files, dict) and files and files.keys() <= paths.keys(), INVALID)
    ours = []
    for name, checksum in files.items():
        path = paths[name]
        raw = read(path)
        if raw is not None:
            check(digest(raw) == checksum, CHANGED)
            ours.append((path, raw, None))
    cfg_raw = read(profile.config)
    actual = fingerprint(cfg_raw)
    if len(ours) == len(files) and actual == plan["after"]:
        changes = [(path, data, data) for path, data, _ in ours]
        changes += [(profile.config, cfg_raw, cfg_raw), (profile.root / MARKER, None, b"1.1.0\n")]
        commit([*changes, (JOURNAL, pending, None)])
        return "upgraded"
    check(actual == plan["before"], CHANGED)
    # The snapshot may have changed since the interrupted attempt. Reconfirm it.
    commit([*ours, (profile.config, cfg_raw, cfg_raw), (JOURNAL, pending, None)])
    return "upgrade-reset"


def upgrade(profile, review):
    status, files = preview(profile)
    check(status != "conflict", CONFLICT)
    check(status in ("available", "resume"), INVALID)
    with guard_old_app(), ExitStack() as stack:
        check(review == profile.inspect()["review"], CHANGED)
        if status == "resume":
            return resume(profile)
        for name in files:
            stack.enter_context(reserve(SOURCE / name))
        raw, agent, override = read(profile.config), read(profile.agent), read(profile.override)
        outputs = {}
        try:
            if VAULT in files:
                outputs["vault"], pool, ids, live, held = vault()
                if CACHE in files:
                    outputs["cache"] = cache(ids)
                if DB in files or held:
                    server.DATA.mkdir(parents=True, exist_ok=True)
                    with tempfile.TemporaryDirectory(dir=safe(server.DATA)) as tmp:
                        outputs["stats"] = build_stats(Path(tmp), files, pool, live, held)
            if GUIDES in files:
                outputs["skills"] = skills_receipt(profile)
            after = legacy_config(profile, files, raw, agent, outputs, stack)
        except (sqlite3.Error, KeyError, ValueError, TypeError, OverflowError) as error:
            raise Issue(INVALID) from error
        check(outputs, PROFILE)
        paths = destinations(profile)
        plan = encrypt(dict(
            owner="upgrade", home=str(profile.home),
            before=fingerprint(raw), after=fingerprint(after),
            outputs={name: digest(data) for name, data in outputs.items()},
        ))
        check(review == profile.inspect()["review"] and files == manifest(), CHANGED)
        # Publish the registration only after the vault and all companion files
        # are present. A durable marker prevents a later uninstall reimporting them.
        changes = [(JOURNAL, None, plan)]
        changes += [(paths[name], None, data) for name, data in outputs.items()]
        changes += [
            (profile.agent, agent, agent), (profile.override, override, override),
            (profile.config, raw, after), (profile.root / MARKER, None, b"1.1.0\n"),
        ]
        commit(changes, profile.test if raw != after else None)
        # The durable marker already records success. A locked leftover
        # journal must not report a failed migration or prompt a second copy.
        try:
            put(JOURNAL, plan, None)
        except (Issue, OSError):
            pass
        return "upgraded"
