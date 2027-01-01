"""Local Research Switch MCP stdio server. Authentication never travels in a tool argument."""

import ctypes as ct
import hashlib
import json
import re
import sqlite3
import ssl
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from ctypes import wintypes as wt
from email.utils import parsedate_to_datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
import exa_tools

# The installed server runs independently of the source checkout.
_version_file = HERE / "VERSION"
VERSION = (
    _version_file.read_text(encoding="ascii").strip()
    if _version_file.is_file()
    else json.loads((HERE.parent / "package.json").read_text(encoding="utf-8"))["version"]
)
# The verified runtime and persistent data are siblings. Never write to the
# WebView profile, or fall back to an older vault when the new one is empty.
APP_DIR = HERE.parent.parent if HERE.parent.name == "runtime" else HERE
DATA = APP_DIR / "data"
ROOT = DATA / "tavily"
VAULT = ROOT / "pool.dpapi"
API = "https://api.tavily.com"
EXA_API = "https://api.exa.ai"
PROVIDERS = ("tavily", "exa")


def data_dir(provider):
    if provider not in PROVIDERS:
        raise ValueError("Unknown provider")
    root = DATA / provider
    if root.resolve() != root or any(
        path.is_symlink() or path.is_junction() for path in (APP_DIR, DATA, root)
    ):
        raise ValueError("Unexpected linked data path")
    return root


MAX_BYTES = 16 * 1024 * 1024
FALLBACK = (
    "TAVILY_UNAVAILABLE: Report the failure. Do not retry another connector, "
    "use the CLI or forward this query without permission."
)


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


class Blob(ct.Structure):
    _fields_ = [("size", wt.DWORD), ("data", ct.c_void_p)]


def protect(payload, decrypt=False):
    """Windows DPAPI current user only, no interactive UI."""
    crypto = ct.WinDLL("crypt32.dll", use_last_error=True)
    kernel = ct.WinDLL("kernel32.dll", use_last_error=True)
    free = kernel.LocalFree
    free.argtypes = [ct.c_void_p]
    free.restype = ct.c_void_p
    call = crypto.CryptUnprotectData if decrypt else crypto.CryptProtectData
    call.argtypes = [
        ct.POINTER(Blob),
        ct.c_void_p,
        ct.c_void_p,
        ct.c_void_p,
        ct.c_void_p,
        wt.DWORD,
        ct.POINTER(Blob),
    ]
    call.restype = wt.BOOL
    buf = ct.create_string_buffer(payload)
    inp = Blob(len(payload), ct.addressof(buf))
    out = Blob()
    try:
        if not call(ct.byref(inp), None, None, None, None, 1, ct.byref(out)):
            raise OSError("Windows cannot open the local credential store")
        return ct.string_at(out.data, out.size)
    finally:
        ct.memset(buf, 0, len(payload))
        if out.data:
            ct.memset(out.data, 0, out.size)
            free(out.data)


def file_identity(path):
    info = path.stat()
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns)


def load_vault(provider="tavily"):
    root = data_dir(provider)
    vault = root / "pool.dpapi"
    if vault.resolve() != vault or not 0 < vault.stat().st_size <= 1024 * 1024:
        raise ValueError("Invalid vault path")
    obj = json.loads(protect(vault.read_bytes(), True))
    tokens = obj.get("tokens")
    if (
        obj.get("provider") != provider
        or obj.get("version") != 1
        or not isinstance(obj.get("manager"), list)
        or not isinstance(tokens, list)
        or not 0 < len(tokens) <= 64
        or not re.fullmatch("[a-f0-9]{24}", obj.get("id", ""))
    ):
        raise ValueError("Invalid key store")
    for token in tokens:
        if (
            not isinstance(token, str)
            or not re.fullmatch(
                r"(?:tvly-)[A-Za-z0-9_.-]{16,200}" if provider == "tavily" else r"[A-Za-z0-9_.-]{16,200}",
                token,
            )
            or token.lower().startswith("tvly-") != (provider == "tavily")
        ):
            raise ValueError("Wrong provider or invalid key")
    return obj


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Transport:
    def __init__(self, provider="tavily"):
        if provider not in PROVIDERS:
            raise ValueError("Unknown provider")
        self.provider = provider
        self.context = ssl.create_default_context()

    def __call__(self, token, endpoint, body, timeout=25):
        if self.provider == "exa":
            # An ambiguous timeout may already have incurred a cost.
            return self.single_request(token, endpoint, body, timeout)
        deadline = time.monotonic() + timeout
        for attempt in range(2):
            code, reply, wait = self.single_request(token, endpoint, body, deadline - time.monotonic())
            if endpoint != "/search" or code not in (502, 503, 504, 599) or attempt:
                return code, reply, wait
            if code == 599 and reply.get("kind") not in (
                "ConnectionResetError",
                "SSLEOFError",
                "gaierror",
                "ConnectionRefusedError",
                "RemoteDisconnected",
                "ConnectionAbortedError",
            ):
                return code, reply, wait
            if wait > 4 or deadline - time.monotonic() < max(wait, 1) + 3:
                return code, reply, wait
            time.sleep(max(wait, 1))

    def single_request(self, token, endpoint, body, timeout):
        headers = {
            "Accept": "application/json",
            "Content-Type": "application/json",
            "User-Agent": "Research-Switch/" + VERSION,
        }
        if self.provider == "exa":
            if endpoint not in ("/search", "/contents") or token.lower().startswith("tvly-"):
                raise ValueError("Invalid Exa request")
            base = EXA_API
            headers["x-api-key"] = token
        else:
            if endpoint not in (
                "/search",
                "/extract",
                "/crawl",
                "/map",
                "/research",
                "/usage",
            ) and not re.fullmatch(r"/research/[A-Za-z0-9_-]{1,180}", endpoint):
                raise ValueError("Unsupported endpoint")
            if not token.startswith("tvly-"):
                raise ValueError("Invalid Tavily credential")
            base = API
            headers["Authorization"] = "Bearer " + token
        req = urllib.request.Request(
            base + endpoint, data=None if body is None else compact(body).encode("utf-8"), headers=headers
        )
        opener = urllib.request.build_opener(NoRedirect(), urllib.request.HTTPSHandler(context=self.context))
        try:
            with opener.open(req, timeout=max(1, min(timeout, 55))) as resp:
                data = resp.read(MAX_BYTES + 1)
                if len(data) > MAX_BYTES:
                    return 598, {}, 0
                return resp.status, json.loads(data), 0
        except urllib.error.HTTPError as exc:
            code = exc.code
            tag = ""
            try:
                if self.provider == "exa" and code == 402:
                    try:
                        tag = exa_tools.error_code(json.loads(exc.read(32768)))
                    except (ValueError, OSError):
                        pass
                retry = exc.headers.get("Retry-After") or ("60" if code == 429 else "1")
                try:
                    wait = max(1, int(retry))
                except (TypeError, ValueError):
                    try:
                        wait = max(1, int(parsedate_to_datetime(retry).timestamp() - time.time() + 1))
                    except Exception:
                        wait = 60
            finally:
                exc.close()
            return code, ({"tag": tag} if tag else {}), min(wait, 86400)
        except Exception as exc:
            kind = type(getattr(exc, "reason", None) or exc).__name__
            return 599, {"kind": kind}, 0


class Cooldowns:
    """No URLs, account metadata, queries, credential values or response bodies are persisted."""

    def __init__(self, path, namespace, clock=time.time, records=(), teams=(), vault_path=None):
        self.clock = clock
        self.records = records
        self.teams = teams
        self.vault_path = vault_path
        self.stamp = file_identity(vault_path) if vault_path else None
        self.namespace = namespace
        self.lock = threading.RLock()
        self.db = sqlite3.connect(path, timeout=12, check_same_thread=False)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA synchronous=NORMAL")
        self.db.execute("PRAGMA trusted_schema=OFF")
        self.db.executescript((HERE / "health.sql").read_text(encoding="utf-8"))
        with self.db:
            self.db.execute("DELETE FROM pauses WHERE until<=?", (clock(),))
            self.db.execute("DELETE FROM team_pauses WHERE until<=?", (clock(),))

    def pause_team(self, slot, duration):
        if not self.teams:
            self.pause(-1, duration, "team limit")
            return
        with self.lock, self.db:
            self.db.execute(
                "INSERT INTO team_pauses VALUES(?,?,'team limit') ON CONFLICT(team) DO UPDATE SET until=max(until,excluded.until)",
                (self.teams[slot], self.clock() + duration),
            )

    def record(self, slot):
        if slot == -1:
            return "*"
        return self.records[slot] if self.records else str(slot)

    def finish(self, slot, attempt, status, cost=None):
        # Only the most recently started request controls the displayed status.
        # Every completed request contributes its own known cost, even if late.
        with self.lock, self.db:
            self.db.execute(
                "UPDATE activity SET last_status=CASE WHEN attempt=? THEN ? ELSE last_status END,"
                "cost_nanos=cost_nanos+?,priced=priced+? WHERE rid=?",
                (attempt, status, cost or 0, int(cost is not None), self.record(slot)),
            )

    def paused(self, slot):
        with self.lock:
            row = self.db.execute(
                "SELECT until FROM pauses WHERE pool=? AND rid=?", (self.namespace, self.record(slot))
            ).fetchone()
        return bool(row and row[0] > self.clock())

    def pause(self, slot, duration, tag):
        rid = self.record(slot)
        with self.lock, self.db:
            # A late failure must not recreate a deleted key's health record.
            self.db.execute(
                "INSERT INTO pauses SELECT ?,?,?,? WHERE ? OR EXISTS(SELECT 1 FROM activity WHERE rid=?) "
                "ON CONFLICT(pool,rid) DO UPDATE SET until=excluded.until,tag=excluded.tag "
                "WHERE excluded.until >= until",
                (self.namespace, rid, self.clock() + duration, tag, slot == -1 or not self.vault_path, rid),
            )

    def reserve(self, channel, slots, attempted):
        # Claim a position in the same transaction used for GUI edits. Network
        # I/O happens after commit. The vault is atomically replaced, never edited.
        with self.lock, self.db:
            self.db.execute("BEGIN IMMEDIATE")
            pool = self.namespace
            if self.vault_path and file_identity(self.vault_path) != self.stamp:
                raise Unavailable("Pool changed before reservation")
            ids = [self.record(i) for i in range(slots)]
            skip = {
                row[0]
                for row in self.db.execute(
                    "SELECT rid FROM pauses WHERE pool=? AND until>?", (pool, self.clock())
                )
            }
            if "*" in skip:
                raise Unavailable("Service is cooling down")
            if self.teams:
                blocked = {
                    row[0]
                    for row in self.db.execute("SELECT team FROM team_pauses WHERE until>?", (self.clock(),))
                }
                skip.update(ids[i] for i, team in enumerate(self.teams) if team in blocked)
            row = self.db.execute(
                "SELECT rid FROM turns WHERE pool=? AND channel=?", (pool, channel)
            ).fetchone()
            start = ids.index(row[0]) if row and row[0] in ids else 0
            for offset in range(slots):
                slot = (start + offset) % slots
                rid = ids[slot]
                if slot in attempted or rid in skip:
                    continue
                self.db.execute(
                    "INSERT OR REPLACE INTO turns VALUES (?,?,?)", (pool, channel, ids[(slot + 1) % slots])
                )
                self.db.execute(
                    "INSERT INTO counts VALUES (?,?,?,1) ON CONFLICT(pool,channel,rid) DO UPDATE SET calls=calls+1",
                    (pool, channel, rid),
                )
                (attempt,) = self.db.execute(
                    "INSERT INTO activity(rid,last_used,last_status,attempt) VALUES(?,?,'pending',1) "
                    "ON CONFLICT(rid) DO UPDATE SET last_used=excluded.last_used,last_status='pending',"
                    "attempt=attempt+1 RETURNING attempt",
                    (rid, int(self.clock())),
                ).fetchone()
                return slot, attempt
            raise Unavailable("All eligible keys unavailable")

    def stats(self, channel, n):
        with self.lock:
            ids = [self.record(i) for i in range(n)]
            row = self.db.execute(
                "SELECT rid FROM turns WHERE pool=? AND channel=?", (self.namespace, channel)
            ).fetchone()
            counts = dict(
                self.db.execute(
                    "SELECT rid,calls FROM counts WHERE pool=? AND channel=?", (self.namespace, channel)
                )
            )
            start = ids.index(row[0]) if row and row[0] in ids else 0
            return {"cursor": start + 1, "attempts": [counts.get(rid, 0) for rid in ids]}

    def close(self):
        self.db.close()


class Unavailable(Exception):
    pass


class BadInput(Exception):
    pass


class Cancelled(Exception):
    pass


def outcome(status):
    if 200 <= status < 300:
        return "ok"
    return {
        400: "bad_input",
        401: "auth",
        402: "budget",
        403: "denied",
        422: "bad_input",
        429: "rate",
        432: "budget",
        433: "budget",
    }.get(status, "unavailable")


class Router:
    def __init__(self, keys, pauses, request, provider="tavily"):
        self.provider = provider
        self.keys = keys
        self.pauses = pauses
        self.request = request
        self.transition = threading.Lock()

    def key_exhausted(self, idx, remaining_time):
        # 432 is ambiguous. Require evidence of a key-level cap with plan headroom.
        if self.pauses.paused(idx):
            return True
        status, usage, _ = self.request(self.keys[idx], "/usage", None, min(10, remaining_time))
        if status != 200 or not isinstance(usage, dict):
            return False
        key = usage.get("key") or {}
        acct = usage.get("account") or {}
        u, k = key.get("usage"), key.get("limit")
        a, b = acct.get("plan_usage"), acct.get("plan_limit")
        if not all(type(x) in (float, int) and x >= 0 for x in (u, k, a, b)):
            return False
        return u >= k and a < b

    def run_exa(self, channel, params, cancel):
        deadline = time.monotonic() + 65
        attempted = set()
        while len(attempted) < len(self.keys):
            if cancel.is_set():
                raise Cancelled()
            remaining = deadline - time.monotonic()
            if remaining < 2:
                raise Unavailable("Request deadline")
            idx, attempt = self.pauses.reserve(channel, len(self.keys), attempted)
            attempted.add(idx)
            status, data, retry = self.request(self.keys[idx], "/" + channel, params, min(50, remaining))
            if 200 <= status < 300:
                cost = exa_tools.cost_nanos(data)
                try:
                    out = exa_tools.result(channel, data, params)
                except ValueError:
                    self.pauses.finish(idx, attempt, "unavailable", cost)
                    raise Unavailable("Unexpected response")
                failed = bool(out.get("failed_results"))
                outcome_tag = "partial" if failed and out["results"] else "unavailable" if failed else "ok"
                self.pauses.finish(idx, attempt, outcome_tag, cost)
                if cancel.is_set():
                    raise Cancelled()
                return out
            self.pauses.finish(idx, attempt, outcome(status))
            if cancel.is_set():
                raise Cancelled()
            if status == 401:
                self.pauses.pause(idx, 3600, "authentication")
                continue
            if status == 402:
                tag = exa_tools.error_code(data)
                if tag == exa_tools.KEY_BUDGET:
                    self.pauses.pause(idx, 3600, "individual limit")
                    continue
                if tag in exa_tools.TEAM_BUDGETS:
                    self.pauses.pause_team(idx, 900)
                else:
                    self.pauses.pause(-1, 900, "plan or unconfirmed limit")
                raise Unavailable("Shared or unconfirmed credit limit")
            if status == 429:
                self.pauses.pause(-1, retry or 60, "rate limit")
                raise Unavailable("Rate limited")
            if status in (400, 422):
                raise BadInput("Exa rejected the arguments. Check the tool schema.")
            if status == 403:
                raise Unavailable("Access denied or policy restriction")
            if status >= 500:
                self.pauses.pause(-1, 20, "service unavailable")
            raise Unavailable("Exa unavailable. Request not repeated.")
        raise Unavailable("No eligible key")

    def run(self, method, params, cancel):
        if self.provider == "exa":
            return self.run_exa(method, params, cancel)
        deadline = time.monotonic() + (260 if method == "research" else 100)
        attempted = set()
        while len(attempted) < len(self.keys):
            if cancel.is_set():
                raise Cancelled()
            remaining = deadline - time.monotonic()
            if remaining < 2:
                raise Unavailable("Request deadline")
            idx, attempt = self.pauses.reserve(method, len(self.keys), attempted)
            attempted.add(idx)
            token = self.keys[idx]
            status, data, retry = self.request(token, "/" + method, params, min(50, remaining))
            if 200 <= status < 300:
                try:
                    if cancel.is_set():
                        raise Cancelled()
                    if not isinstance(data, dict):
                        raise Unavailable("Unexpected response")
                    if method == "research":
                        data = self.poll_research(token, data, cancel, deadline)
                    elif not isinstance(data.get("results"), list):
                        raise Unavailable("No results field")
                except (Cancelled, Unavailable):
                    self.pauses.finish(idx, attempt, "unavailable")
                    raise
                self.pauses.finish(idx, attempt, "ok")
                return data
            self.pauses.finish(idx, attempt, outcome(status))
            if cancel.is_set():
                raise Cancelled()
            if status == 401:
                self.pauses.pause(idx, 3600, "authentication")
                continue
            if status == 432:
                with self.transition:
                    if self.pauses.paused(-1):
                        raise Unavailable("Spending limit")
                    if self.key_exhausted(idx, max(1, deadline - time.monotonic())):
                        self.pauses.pause(idx, 3600, "individual limit")
                        continue
                    self.pauses.pause(-1, 900, "plan or unconfirmed limit")
                raise Unavailable("Plan or unconfirmed quota limit")
            if status == 433:
                self.pauses.pause(-1, 900, "paygo cap")
                raise Unavailable("Pay-as-you-go limit")
            if status == 429:
                self.pauses.pause(-1, retry or 60, "rate limit")
                raise Unavailable("Rate limited")
            if status in (400, 422):
                raise BadInput(
                    "The service rejected these arguments. Check the schema before correcting them."
                )
            if status == 434:
                raise Unavailable("The requested cache freshness cannot currently be met")
            if status == 403:
                raise Unavailable("Access denied")
            if status >= 500:
                self.pauses.pause(-1, 20, "service unavailable")
            kind = data.get("kind", "") if status == 599 and isinstance(data, dict) else ""
            raise Unavailable("Service or network unavailable (%d %s)" % (status, kind))
        raise Unavailable("All eligible keys unavailable")

    def poll_research(self, token, data, cancel, deadline):
        if data.get("status") == "completed" or ("content" in data and not data.get("request_id")):
            return data
        ident = data.get("request_id")
        if not isinstance(ident, str) or not re.fullmatch("[A-Za-z0-9_-]{1,180}", ident):
            raise Unavailable("Missing research id")
        # Never resubmit a job once accepted. Poll only on the originating key.
        delay = 3
        while data.get("status") not in ("completed", "failed"):
            remaining = deadline - time.monotonic()
            if remaining < delay + 1:
                raise Unavailable("Research still pending. Do not resubmit. Request id " + ident)
            if cancel.wait(delay):
                raise Cancelled()
            status, data, retry = self.request(token, "/research/" + ident, None, min(25, remaining - delay))
            if status == 429:
                delay = max(3, retry)
                continue
            if status != 200 or not isinstance(data, dict):
                raise Unavailable("Research status unavailable. Do not resubmit. Request id " + ident)
            delay = min(delay + 1, 8)
        if data.get("status") != "completed":
            raise Unavailable("Research did not complete. Do not resubmit.")
        return data


def local_router(provider="tavily"):
    root = data_dir(provider)
    path = root / "pool.dpapi"
    stamp = file_identity(path)
    vault = load_vault(provider)
    rows = [r for r in vault.get("manager") or [] if r.get("disabled") is None]
    if len(rows) != len(vault["tokens"]) or len(set(vault["tokens"])) != len(rows):
        raise ValueError("Inconsistent active key count")
    records = [r["rid"] for r in rows]
    if len(set(records)) != len(records) or any(not re.fullmatch("[a-f0-9]{32}", rid) for rid in records):
        raise ValueError("Invalid record")
    teams = (
        [hashlib.sha256(r.get("team", "").strip().encode()).hexdigest() for r in rows]
        if provider == "exa"
        else []
    )
    path_db = root / "health.sqlite3"
    if any(
        p.resolve() != p
        for p in (
            path_db,
            root / "health.sqlite3-wal",
            root / "health.sqlite3-shm",
            root / "health.sqlite3-journal",
        )
    ):
        raise ValueError("Linked health database")
    request = Transport(provider)
    pauses = Cooldowns(path_db, vault["id"], records=records, teams=teams, vault_path=path)
    if stamp != pauses.stamp:
        pauses.close()
        raise Unavailable("Pool changed during load")
    return Router(vault["tokens"], pauses, request, provider)


S = {"type": "string"}
B = {"type": "boolean"}
SA = {"type": "array", "items": S}


def choice(*values):
    return {"type": "string", "enum": list(values)}


def number(lo, hi):
    return {"type": "integer", "minimum": lo, "maximum": hi}


def tool(name, description, required, fields):
    return {
        "name": "tavily_" + name,
        "description": description,
        "inputSchema": {
            "type": "object",
            "properties": fields,
            "required": [required],
            "additionalProperties": False,
        },
        "annotations": {
            "readOnlyHint": True,
            "openWorldHint": True,
            "idempotentHint": False,
            "destructiveHint": False,
        },
    }


META = {"include_usage": B, "include_favicon": B}
FORM = {"format": choice("markdown", "text"), "extract_depth": choice("basic", "advanced")}
SITE = {
    "url": S,
    "instructions": S,
    "max_depth": number(1, 5),
    "max_breadth": number(1, 500),
    "limit": number(1, 500),
    "select_paths": SA,
    "select_domains": SA,
    "exclude_paths": SA,
    "exclude_domains": SA,
    "allow_external": B,
    "include_usage": B,
}
FILE = {
    "type": "object",
    "properties": {"name": S, "data": S, "type": choice("base64")},
    "required": ["name", "data"],
    "additionalProperties": False,
}
TOOLS = [
    tool(
        "search",
        "Search the web with Tavily. Returns source URLs, titles and excerpts. Use extract to verify a page.",
        "query",
        {
            "query": S,
            "search_depth": choice("basic", "advanced", "fast", "ultra-fast"),
            "max_results": number(0, 20),
            "topic": choice("general", "news", "finance"),
            "time_range": choice("day", "week", "month", "year", "d", "w", "m", "y"),
            "start_date": S,
            "end_date": S,
            "country": S,
            "include_domains": SA,
            "exclude_domains": SA,
            "max_age_hours": {
                **number(-1, 720),
                "description": "Allowed age of cached pages in hours. 0 forces live fetching.",
            },
            "include_published_date": B,
            "filter_by_published_date": B,
            "include_images": B,
            "include_image_descriptions": B,
            "include_raw_content": B,
            "exact_match": B,
            "chunks_per_source": number(1, 5),
            **META,
        },
    ),
    tool(
        "extract",
        "Read a known webpage or up to 20 URLs with Tavily. Check failed_results.",
        "urls",
        {
            "urls": {**SA, "minItems": 1, "maxItems": 20},
            "query": S,
            "chunks_per_source": number(1, 5),
            "include_images": B,
            **FORM,
            **META,
        },
    ),
    tool("map", "List URLs within a site without extracting page bodies. Set a small limit.", "url", SITE),
    tool(
        "crawl",
        "Read content from linked pages of a site with a bounded limit.",
        "url",
        {**SITE, **FORM, **META, "chunks_per_source": number(1, 5)},
    ),
    tool(
        "research",
        "Run a cited multi-source Tavily research job. Use mini for focused questions. Do not repeat a submitted job.",
        "input",
        {
            "input": S,
            "model": choice("mini", "pro", "auto"),
            "files": {"type": "array", "items": FILE, "maxItems": 5},
        },
    ),
]
CATALOG = {"tavily": TOOLS, "exa": exa_tools.TOOLS}
SCHEMAS = {t["name"]: t["inputSchema"] for tools in CATALOG.values() for t in tools}
SERVER_IDS = {"tavily": "tavily_local", "exa": "exa_local"}
EXA_FALLBACK = (
    "EXA_UNAVAILABLE: Report the failure. Do not forward this query to another service without permission."
)


def validate(value, schema):
    kind = schema["type"]
    if (
        type(value)
        is not {"object": dict, "integer": int, "string": str, "boolean": bool, "array": list}[kind]
    ):
        raise BadInput("Parameter type mismatch.")
    if kind == "string" and not schema.get("minLength", 0) <= len(value) <= schema.get(
        "maxLength", MAX_BYTES
    ):
        raise BadInput("Text length out of range.")
    if kind == "object":
        if set(value) - schema["properties"].keys() or set(schema.get("required", [])) - value.keys():
            raise BadInput("Unknown or missing parameter.")
        for key, part in value.items():
            validate(part, schema["properties"][key])
    if kind == "array":
        if not schema.get("minItems", 0) <= len(value) <= schema.get("maxItems", 1000):
            raise BadInput("List length out of range.")
        for part in value:
            validate(part, schema["items"])
    if kind == "integer" and not schema["minimum"] <= value <= schema["maximum"]:
        raise BadInput("Number out of range.")
    if "enum" in schema and value not in schema["enum"]:
        raise BadInput("Value outside allowed parameters.")


def message(text):
    return {"isError": True, "content": [{"type": "text", "text": text}]}


def execute(name, params, router, cancel, provider=None):
    provider = provider or getattr(router, "provider", "tavily")
    fallback = EXA_FALLBACK if provider == "exa" else FALLBACK
    try:
        if (
            not isinstance(name, str)
            or name not in {t["name"] for t in CATALOG[provider]}
            or type(params) != dict
        ):
            raise BadInput("Unknown tool or bad arguments.")
        if set(params) - SCHEMAS[name]["properties"].keys():
            raise BadInput("Unknown or missing parameter.")
        # Some clients serialize absent optional fields as JSON null.
        args = {k: v for k, v in params.items() if v is not None}
        validate(args, SCHEMAS[name])
        if re.search(r"tvly-[a-zA-Z0-9_.-]{15,}", compact(args)):
            raise BadInput("Never include keys in tool arguments.")
        if name in ("tavily_crawl", "tavily_map"):
            args.setdefault("limit", 10)
        channel = name[7:]
        if provider == "exa":
            channel = exa_tools.CHANNELS[name]
            try:
                args = exa_tools.body(channel, args)
            except ValueError:
                raise BadInput("Provide a nonempty query or valid HTTP(S) URLs.")
        if not router or router.provider != provider:
            raise Unavailable("Key store unavailable")
        serialized = compact(args)
        if any(k in serialized for k in router.keys):
            raise BadInput("Never include credentials in tool arguments.")
        result = router.run(channel, args, cancel)
        out = compact(result)
        if any(k in out for k in router.keys):
            raise Unavailable("Credential-like response blocked")
        # A Contents request can succeed at the HTTP layer while every URL fails.
        all_failed = (
            provider == "exa"
            and channel == "contents"
            and not result["results"]
            and bool(result["failed_results"])
        )
        return {
            "isError": all_failed,
            "content": [{"type": "text", "text": out}],
            "structuredContent": result,
        }
    except Cancelled:
        return message("Request cancelled.")
    except Unavailable as exc:
        reason = str(exc)
        if router and any(k in reason for k in router.keys):
            return message(fallback)
        return message(fallback + " Reason: " + reason)
    except BadInput as exc:
        return message(str(exc))
    except Exception:
        return message(fallback)


def serve(provider="tavily"):
    # A fresh vault snapshot per call. A submitted research job retains its original key.
    transition = threading.Lock()
    write_lock = threading.Lock()
    pending = {}
    control = threading.Lock()
    pool = ThreadPoolExecutor(max_workers=4)

    def send(ident, result=None, code=None, msg=None):
        obj = {"jsonrpc": "2.0", "id": ident}
        if code is not None:
            obj["error"] = {"code": code, "message": msg}
        else:
            obj["result"] = result
        with write_lock:
            sys.stdout.buffer.write((compact(obj) + "\n").encode("utf-8"))
            sys.stdout.buffer.flush()

    def call(ident, params, signal):
        router = None
        try:
            try:
                router = local_router(provider)
                router.transition = transition
            except Exception:
                router = None
            result = execute(params.get("name"), params.get("arguments", {}), router, signal, provider)
            if not signal.is_set():
                send(ident, result)
        finally:
            if router:
                router.pauses.close()
            with control:
                pending.pop(ident, None)

    try:
        for line in sys.stdin.buffer:
            if not line.strip():
                continue
            try:
                obj = json.loads(line)
            except Exception:
                send(None, code=-32700, msg="Parse error")
                continue
            if not isinstance(obj, dict) or obj.get("jsonrpc") != "2.0":
                send(None, code=-32600, msg="Invalid request")
                continue
            method = obj.get("method")
            ident = obj.get("id")
            params = obj.get("params") or {}
            if not isinstance(params, dict):
                if ident is not None:
                    send(ident, code=-32602, msg="Invalid params")
                continue
            if method == "notifications/cancelled":
                req = params.get("requestId")
                if isinstance(req, (str, int)):
                    with control:
                        if req in pending:
                            pending[req].set()
                continue
            if not isinstance(ident, (int, str)) or not method:
                continue
            if method == "initialize":
                pv = params.get("protocolVersion")
                versions = ("2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25")
                send(
                    ident,
                    {
                        "protocolVersion": pv if pv in versions else versions[-1],
                        "capabilities": {"tools": {"listChanged": False}},
                        "serverInfo": {"name": SERVER_IDS[provider], "version": VERSION},
                        "instructions": (
                            "Use the local "
                            + provider
                            + " tools when requested or selected by the user. Respect their search preference. Do not forward a query on failure without permission."
                        ),
                    },
                )
            elif method == "ping":
                send(ident, {})
            elif method == "tools/list":
                send(ident, {"tools": CATALOG[provider]})
            elif method == "tools/call":
                with control:
                    if ident in pending or len(pending) >= 32:
                        send(ident, code=-32600, msg="Duplicate id or full queue")
                        continue
                    signal = threading.Event()
                    pending[ident] = signal
                pool.submit(call, ident, params, signal)
            elif method in ("resources/list", "resources/templates/list", "prompts/list"):
                send(
                    ident,
                    {
                        {
                            "resources/list": "resources",
                            "resources/templates/list": "resourceTemplates",
                            "prompts/list": "prompts",
                        }[method]: []
                    },
                )
            else:
                send(ident, code=-32601, msg="Method not found")
    finally:
        with control:
            for x in pending.values():
                x.set()
        pool.shutdown(wait=True, cancel_futures=True)


if __name__ == "__main__":
    if len(sys.argv) == 1:
        serve()
    elif len(sys.argv) == 3 and sys.argv[1] == "--provider" and sys.argv[2] in PROVIDERS:
        serve(sys.argv[2])
    else:
        sys.exit("Usage: server.py --provider tavily|exa")
