"""Exercise the verified Python bundle only within the temporary integration profile."""

import json
import os
import sys
import threading
from pathlib import Path

import github
import local_files
import manage
import server

home = Path(os.environ["CODEX_HOME"]).parent
assert home.name.startswith("integration-")
assert home.parent == Path(__file__).resolve().parents[1] / "build" / "tests"
assert server.APP_DIR.parent == Path(os.environ["LOCALAPPDATA"])
assert manage.HERE.parent == server.APP_DIR / "runtime"
assert Path.home() == home


def expect_issue(fn):
    try:
        fn()
    except local_files.Issue:
        return
    raise AssertionError("Operation should be refused")


def no_network(event, args):
    if event in ("socket.connect", "socket.sendto", "socket.getaddrinfo"):
        raise AssertionError("Network should not be used in offline integration tests")


sys.addaudithook(no_network)
profile = manage.Profile("exa")
before = profile.config.read_bytes()
original = profile.test
profile.test = lambda: local_files.check(False, "expected failure")
expect_issue(lambda: profile.run("install", profile.inspect()["review"]))
assert profile.config.read_bytes() == before and not profile.receipt.exists()
profile.test = original
print("PASS failed handshake rolls back registration and receipt")


def external_write():
    # Another manager saved independently before a successful handshake returned.
    profile.config.write_bytes(before + b"# changed by another writer\n")


profile.test = external_write
expect_issue(lambda: profile.run("install", profile.inspect()["review"]))
assert profile.config.read_bytes() == before + b"# changed by another writer\n"
assert not profile.receipt.exists()
profile.test = original
profile.config.write_bytes(before)
print("PASS concurrent external edits during the handshake are preserved")

foreign = home / ".external-profile"
foreign.mkdir()
saved = os.environ["CODEX_HOME"]
os.environ["CODEX_HOME"] = str(foreign)
expect_issue(lambda: manage.Profile("tavily").inspect())
assert not list(foreign.iterdir())
os.environ["CODEX_HOME"] = saved
print("PASS a different CODEX_HOME cannot inherit ownership")

for provider in ("tavily", "exa"):
    app = manage.Profile(provider)
    # Test the pinned download path without making a network request.
    baseline = app.skills.upstream()
    fetch = github.fetch
    try:
        if provider == "exa":
            github.fetch = lambda url, limit: baseline[url.split("/")[-1]]
        else:
            archive = (Path(__file__).resolve().parents[1] / "vendor/skills.zip").read_bytes()
            github.fetch = lambda url, limit: archive
        online = app.skills.package(download=True)
        assert online == app.skills.package()
        if provider == "tavily":
            assert online == baseline
    finally:
        github.fetch = fetch
    app.root.mkdir(exist_ok=True, parents=True)
    keys = [("tvly-" if provider == "tavily" else "exa-") + "fixture-local-only-0001"]
    store = dict(
        version=1,
        id="b" * 24,
        provider=provider,
        tokens=keys,
        manager=[dict(rid="a" * 32, disabled=None, team="test")],
    )
    path = app.root / "pool.dpapi"
    path.write_bytes(server.protect(json.dumps(store).encode()))
    router = server.local_router(provider)
    assert router.keys == keys
    router.request = lambda *args: (200, {"results": []}, 0)
    name = "tavily_search" if provider == "tavily" else "web_search_exa"
    assert not server.execute(name, {"query": "sample"}, router, threading.Event())["isError"]
    assert router.pauses.stats("search", 1)["attempts"] == [1]
    router.pauses.close()
    store["provider"] = "tavily" if provider == "exa" else "exa"
    path.write_bytes(server.protect(json.dumps(store).encode()))
    try:
        server.local_router(provider)
        raise AssertionError("Vault impersonation accepted")
    except ValueError:
        pass
print("PASS pinned snapshots, DPAPI data boundaries and independent local router execution")
