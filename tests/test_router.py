import json
import runpy
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

server = runpy.run_path(str(Path(__file__).resolve().parents[1] / "mcp/server.py"))
Cooldowns, Router, execute = [server[k] for k in ("Cooldowns", "Router", "execute")]
TOKENS = ["fake-credential-%02d" % i for i in range(10)]
OK = (200, {"results": [{"url": "https://docs.tavily.com/"}]}, 0)


def keyusage(used=20, lim=20, plan=150, planlim=1000):
    return (
        200,
        dict(key={"usage": used, "limit": lim}, account={"plan_usage": plan, "plan_limit": planlim}),
        0,
    )


def invoke(r, kind="search", args=None):
    if args is None:
        args = {"query": "docs"}
    res = execute("tavily_" + kind, args, r, threading.Event())
    assert not any(k in json.dumps(res) for k in TOKENS)
    return res


class Fake:
    def __init__(self, values=None):
        self.history = []
        self.values = list(values or [])

    def __call__(self, key, url, body, timeout):
        self.history.append((TOKENS.index(key) + 1, url))
        return self.values.pop(0) if self.values else OK


def router(vals=(), clock=time.time, keys=TOKENS):
    return Router(keys, Cooldowns(":memory:", "test", clock), Fake(vals))


def blocked(res):
    return res["isError"] and "TAVILY_UNAVAILABLE" in res["content"][0]["text"]


R = router()
for i in range(23):
    assert not invoke(R)["isError"]
    if i == 2:
        for method, params in [
            ("extract", {"urls": ["https://docs.tavily.com"]}),
            ("map", {"url": "https://docs.tavily.com"}),
            ("crawl", {"url": "https://docs.tavily.com"}),
        ]:
            assert not invoke(R, method, params)["isError"]
assert [i for i, url in R.request.history if url == "/search"] == list(range(1, 11)) * 2 + [1, 2, 3]
print("PASS round-robin: two wraps, 23 calls, 3 other tools leave search order intact")
t = [0]
R = router([(401, {}, 0), (432, {}, 0), keyusage()], lambda: t[0])
assert not invoke(R)["isError"]
assert R.request.history == [(1, "/search"), (2, "/search"), (2, "/usage"), (3, "/search")]
for i in range(8):
    assert not invoke(R)["isError"]
assert R.request.history[-1] == (3, "/search")
t[0] += 3601
for i in range(8):
    invoke(R)
assert R.request.history[-1] == (1, "/search")
print("PASS authentication, individual exhaustion, skip and recovery")
R = router([(401, {}, 0)] * 10)
assert blocked(invoke(R)) and blocked(invoke(R)) and len(R.request.history) == 10
R = router([(432, {}, 0), keyusage()] * 10)
assert blocked(invoke(R)) and len(R.request.history) == 20
assert not invoke(router(), args={"query": "test", "max_age_hours": 24})["isError"]
print("PASS all keys unavailable, bounded attempts and fallback marker, cache age accepted")
for code in (403, 429, 433, 434, 500, 502, 599):
    R = router([(code, {}, 124)])
    assert blocked(invoke(R)) and len(R.request.history) == 1, code
    if code == 429:
        assert blocked(invoke(R)) and len(R.request.history) == 1
for usage in [keyusage(lim=None), keyusage(plan=1000), keyusage(used=1), (429, {}, 45), (503, {}, 60)]:
    R = router([(432, {}, 0), usage])
    assert blocked(invoke(R)) and R.request.history == [(1, "/search"), (1, "/usage")]
print("PASS no routing around plan, spend caps, 429 or ambiguous errors")
for code in (400, 422):
    R = router([(code, {}, 0)])
    assert invoke(R)["isError"] and len(R.request.history) == 1
R = router()
assert invoke(R, args={"query": "do not send", "api_key": "value"})["isError"] and not R.request.history
assert invoke(R, args={"query": "bad", "search_depth": "invalid"})["isError"] and not R.request.history
print("PASS schema validation and rejection of credential parameters")
R = router(
    [
        (200, {"request_id": "abc-id", "status": "pending"}, 0),
        (200, {"status": "completed", "content": "sample"}, 0),
    ]
)
assert not invoke(R, "research", {"input": "check", "model": "mini"})["isError"]
assert R.request.history == [(1, "/research"), (1, "/research/abc-id")]
R = router([(200, {"request_id": "abc-id", "status": "pending"}, 0), (401, {}, 0)])
assert blocked(invoke(R, "research", {"input": "check"}))
assert R.request.history == [(1, "/research"), (1, "/research/abc-id")]
print("PASS long task stays on the submitting key, no paid resubmission")
scratch = Path(__file__).resolve().parents[1] / "build" / "tests"
if scratch.resolve() != scratch:
    raise RuntimeError("Unexpected linked test directory.")
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(dir=scratch) as d:
    p = Path(d) / "rr.sqlite"
    clients = [Router(TOKENS, Cooldowns(p, "batch"), Fake()) for _ in range(4)]
    try:
        with ThreadPoolExecutor(max_workers=12) as pool:
            assert all(not r["isError"] for r in pool.map(lambda x: invoke(clients[x % 4]), range(103)))
    finally:
        for c in clients:
            c.pauses.close()
    R = Router(TOKENS, Cooldowns(p, "batch"), Fake())
    assert R.pauses.stats("search", 10)["attempts"] == [11] * 3 + [10] * 7
    assert not invoke(R)["isError"] and R.request.history == [(4, "/search")]
    R.pauses.close()
    assert not any(k.encode() in p.read_bytes() for k in TOKENS)
print("PASS shared SQLite state, 12 workers, 103 calls, reopen resumes at #4, no tokens in DB")
transport = server["Transport"]()
calls = []


def transient(k, path, params, timeout):
    calls.append((k, path))
    return (502, {}, 1) if len(calls) == 1 else OK


transport.single_request = transient
assert transport(TOKENS[2], "/search", {}) == OK and calls == [(TOKENS[2], "/search")] * 2
calls.clear()
assert transport(TOKENS[2], "/research", {})[0] == 502 and len(calls) == 1
print("PASS one retry on the same slot for transient search failure, none for a submitted job")
