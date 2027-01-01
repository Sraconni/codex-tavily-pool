"""Offline protocol, billing boundary and concurrency checks for Research Switch."""

import json
import runpy
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
server = runpy.run_path(str(ROOT / "mcp" / "server.py"))
Cooldowns, Router, execute = (server[k] for k in ("Cooldowns", "Router", "execute"))
KEYS = ["example-credential-only-%02d" % i for i in range(3)]
RESULT = {
    "results": [{"url": "https://example.org/a", "title": "Result", "highlights": ["text"]}],
    "costDollars": {"total": 0.004},
}


class Fake:
    def __init__(self, replies):
        self.calls = []
        self.replies = list(replies)

    def __call__(self, key, url, data, timeout):
        self.calls.append((KEYS.index(key), url, data))
        return self.replies.pop(0) if self.replies else (200, RESULT, 0)


class Exa(unittest.TestCase):
    def make(self, *replies, teams=("one", "one", "one")):
        self.clock = 100
        self.transport = Fake(replies)
        self.health = Cooldowns(
            ":memory:", "exa", lambda: self.clock, records=["r1", "r2", "r3"], teams=teams
        )
        self.addCleanup(self.health.close)
        self.router = Router(KEYS, self.health, self.transport, "exa")

    def call(self, name="web_search_exa", data=None, failed=False):
        res = execute(name, {"query": "paper"} if data is None else data, self.router, threading.Event())
        self.assertEqual(res["isError"], failed, res if not any(k in str(res) for k in KEYS) else "leak")
        self.assertFalse(any(k in str(res) for k in KEYS))
        return res["content"][0]["text"] if failed else res["structuredContent"]

    def test_late_response_adds_cost_without_overwriting_newer_status(self):
        self.make()
        first, early = self.health.reserve("search", 3, set())
        self.clock += 1
        second, late = self.health.reserve("contents", 3, set())
        self.assertEqual(first, second)
        self.health.finish(second, late, "partial", 5_000_000)
        self.health.finish(first, early, "ok", 2_000_000)
        self.assertEqual(
            self.health.db.execute(
                "SELECT last_used,last_status,cost_nanos,priced FROM activity WHERE rid='r1'"
            ).fetchone(),
            (101, "partial", 7_000_000, 2),
        )

    def test_two_tools_independent_order_and_cost(self):
        self.make()
        for _ in range(2):
            self.call(data={"query": "paper", "numResults": 5})
        self.call("web_fetch_exa", {"urls": ["https://a.example", "https://b.example"]})
        self.call()
        self.assertEqual(
            [(s, p) for s, p, _ in self.transport.calls],
            [(0, "/search"), (1, "/search"), (0, "/contents"), (2, "/search")],
        )
        self.assertEqual(
            self.transport.calls[0][2],
            {"query": "paper", "type": "auto", "numResults": 5, "contents": {"highlights": True}},
        )
        self.assertEqual(self.transport.calls[2][2]["text"], {"maxCharacters": 3000})
        self.assertEqual(self.health.stats("contents", 3)["attempts"], [1, 0, 0])
        self.assertEqual(
            self.health.db.execute(
                "SELECT last_used,last_status,cost_nanos,priced FROM activity WHERE rid='r1'"
            ).fetchone(),
            (100, "ok", 8000000, 2),
        )
        db = "\n".join(self.health.db.iterdump())
        for x in [*KEYS, "paper", "https://", "example.org"]:
            self.assertNotIn(x, db)

    def test_fetch_partial_failure_and_cost_unknown(self):
        self.make(
            (
                200,
                {
                    "results": [{"url": "https://one.example", "text": "abcdef"}],
                    "statuses": [
                        {
                            "id": "https://two.example",
                            "status": "error",
                            "error": {"tag": "NOT_FOUND", "message": KEYS[0]},
                        }
                    ],
                },
                0,
            )
        )
        result = self.call(
            "web_fetch_exa", {"urls": ["https://one.example", "https://two.example"], "maxCharacters": 4}
        )
        self.assertEqual(result["results"][0]["text"], "abcd")
        self.assertTrue(result["results"][0]["truncated"])
        self.assertEqual(result["failed_results"][0]["reason"], "NOT_FOUND")
        self.assertNotIn("costDollars", result)
        self.assertEqual(self.health.db.execute("SELECT priced FROM activity").fetchone()[0], 0)

    def test_fetch_all_failed_is_an_error_and_is_not_repeated(self):
        urls = ["https://one.example", "https://two.example"]
        self.make(
            (
                200,
                {
                    "results": [],
                    "statuses": [
                        {"id": u, "status": "error", "error": {"tag": "NOT_FOUND", "message": KEYS[0]}}
                        for u in urls
                    ],
                    "costDollars": {"total": 0},
                },
                0,
            )
        )
        body = json.loads(self.call("web_fetch_exa", {"urls": urls}, failed=True))
        self.assertEqual([r["url"] for r in body["failed_results"]], urls)
        self.assertEqual(body["costDollars"]["total"], 0)
        self.assertEqual(len(self.transport.calls), 1)
        self.assertEqual(
            self.health.db.execute("SELECT last_status,priced FROM activity").fetchone(), ("unavailable", 1)
        )

    def test_late_failure_does_not_restore_a_removed_key(self):
        self.make()
        slot, attempt = self.health.reserve("search", 3, set())
        # Simulate the manager removing this row under SQLite's write lock.
        self.health.vault_path = Path(__file__)
        self.health.db.execute("DELETE FROM activity WHERE rid='r1'")
        self.health.finish(slot, attempt, "auth")
        self.health.pause(slot, 600, "authentication")
        self.assertFalse(self.health.paused(slot))
        self.assertEqual(self.health.db.execute("SELECT COUNT(*) FROM activity").fetchone()[0], 0)

    def test_invalid_and_individual_limit_can_advance(self):
        self.make((401, {}, 0), (402, {"tag": "API_KEY_BUDGET_EXCEEDED"}, 0))
        self.call()
        self.assertEqual([i for i, _, _ in self.transport.calls], [0, 1, 2])
        self.call()
        self.assertEqual(self.transport.calls[-1][0], 2)

    def test_team_budget_does_not_probe_other_keys(self):
        for tag in ["NO_MORE_CREDITS", "TEAM_BUDGET_EXCEEDED"]:
            self.make((402, {"error": {"code": tag}}, 0), teams=("a", "a", "b"))
            self.assertIn("EXA_UNAVAILABLE", self.call(failed=True))
            self.assertEqual(len(self.transport.calls), 1)
            self.call()
            self.assertEqual(self.transport.calls[1][0], 2)
            self.clock += 901
            self.call()
            self.assertEqual(self.transport.calls[2][0], 0)

    def test_unknown_scope_stops_and_retry_after_is_observed(self):
        for code in (429, 402):
            self.make((code, {}, 121))
            self.call(failed=True)
            self.clock += 120
            self.call(failed=True)
            self.assertEqual(len(self.transport.calls), 1)
            self.clock += 901
            self.call()
            self.assertEqual(len(self.transport.calls), 2)

    def test_no_resend_on_ambiguous_failure_or_denial(self):
        for code in (400, 403, 422, 500, 599):
            self.make((code, {"error": KEYS[0]}, 0))
            self.call(failed=True)
            self.assertEqual(len(self.transport.calls), 1)
        tx = server["Transport"]("exa")
        with patch.object(tx, "single_request", return_value=(599, {"kind": "SSLEOFError"}, 0)) as single:
            self.assertEqual(tx(KEYS[0], "/search", {})[0], 599)
            self.assertEqual(single.call_count, 1)

    def test_arguments_and_cross_provider_keys_rejected_locally(self):
        self.make()
        for args in [
            {"query": "  "},
            {"query": "a", "apiKey": "anything"},
            {"query": "a", "apiKey": None},
            {"query": KEYS[0]},
            {"query": "a", "numResults": True},
            {"query": "a", "numResults": 21},
        ]:
            self.call(data=args, failed=True)
        for bad in [
            [],
            ["file:///c:/secret"],
            ["https://user:pass@example.com"],
            ["https://a b"],
            ["https://example.com"] * 21,
        ]:
            self.call("web_fetch_exa", {"urls": bad}, failed=True)
        self.call("tavily_search", {"query": "a"}, failed=True)
        self.assertEqual(self.transport.calls, [])
        self.assertEqual(server["CATALOG"]["exa"][0]["name"], "web_search_exa")
        for provider, token in [("tavily", KEYS[0]), ("exa", "tvly-local-example-only")]:
            with self.assertRaises(ValueError):
                server["Transport"](provider).single_request(token, "/search", {}, 1)

    def test_cancelled_before_reserve_and_output_guard(self):
        self.make((200, {"results": [{"url": "https://example.org", "title": KEYS[0]}]}, 0))
        cancel = threading.Event()
        cancel.set()
        out = execute("web_search_exa", {"query": "paper"}, self.router, cancel)
        self.assertTrue(out["isError"])
        self.assertEqual(self.transport.calls, [])
        self.call(failed=True)

    def test_actual_request_shape_without_network(self):
        class Reply:
            status = 200

            def __enter__(self):
                return self

            def __exit__(self, *_):
                pass

            def read(self, _):
                return json.dumps(RESULT).encode()

        with patch("urllib.request.build_opener") as opener:
            opener.return_value.open.return_value = Reply()
            tx = server["Transport"]("exa")
            self.assertEqual(tx(KEYS[0], "/contents", {"urls": ["https://a.example"]})[0], 200)
            req = opener.return_value.open.call_args.args[0]
            self.assertEqual(req.full_url, "https://api.exa.ai/contents")
            self.assertEqual(req.get_header("X-api-key"), KEYS[0])
            self.assertNotIn(KEYS[0].encode(), req.data)


if __name__ == "__main__":
    unittest.main()
