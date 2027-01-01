"""Codex user-scope integration. Never take ownership of external connections."""

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import github
import migration
import server
import tomlkit
from local_files import (
    Issue,
    cfg,
    check,
    commit,
    digest,
    dump,
    encrypt,
    read,
    safe,
    state,
)
from skill_manager import Skills

HERE = Path(__file__).resolve().parent
TAVILY_APP = "69f271663a288191ac98f46bed7cb032"
BEGIN = "<!-- research-switch:search begin -->"
END = "<!-- research-switch:search end -->"
WRITES = {
    "upgrade",
    "install",
    "uninstall",
    "preference-on",
    "preference-off",
    "offline",
    "github",
    "update-skills",
    "remove-skills",
}


def preference_text(provider):
    name = "Tavily" if provider == "tavily" else "Exa"
    return (
        BEGIN + "\n## Research Switch\n"
        "- Respect explicit tool requests. Otherwise, prefer "
        + name
        + " via "
        + server.SERVER_IDS[provider]
        + " for web search.\n"
        "- If unavailable, report the failure. Never submit a query to another provider "
        "without permission. Do not resubmit an accepted research job.\n" + END + "\n"
    )


def matches(provider, name, entry):
    """Check transport hints, never return a URL, header or command to the UI."""
    if not isinstance(entry, dict) or entry.get("enabled") is False:
        return False
    args = entry.get("args")
    fields = [name, entry.get("url", ""), entry.get("command", "")]
    if isinstance(args, list):
        fields.extend(args)
    pattern = r"tavily" if provider == "tavily" else r"(?<![a-z0-9])exa(?![a-z0-9])"
    return any(re.search(pattern, field, re.I) for field in fields if isinstance(field, str))


def plugin_conflict(doc, provider):
    for name, entry in doc.get("plugins", {}).items():
        if not isinstance(entry, dict) or entry.get("enabled") is False:
            continue
        overrides = entry.get("mcp_servers", {})
        if any(matches(provider, k, v) for k, v in overrides.items()):
            return True
        if overrides.get(provider, {}).get("enabled") is False:
            continue
        if matches(provider, name, entry) or (provider == "tavily" and TAVILY_APP in name):
            return True
    for name, entry in doc.get("apps", {}).items():
        if not isinstance(entry, dict) or entry.get("enabled") is False:
            continue
        if entry.get("default_tools_enabled") is False:
            continue
        if matches(provider, name, entry) or (provider == "tavily" and TAVILY_APP in name):
            return True
    return False


class Profile:
    def __init__(self, provider):
        self.root = server.data_dir(provider)
        self.provider = provider
        self.local = server.SERVER_IDS[provider]
        self.home = safe(Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex"))
        self.config = self.home / "config.toml"
        self.agent = self.home / "AGENTS.md"
        self.override = self.home / "AGENTS.override.md"
        self.receipt = self.root / "mcp-install.dpapi"
        self.pref_file = server.DATA / "search-preference.dpapi"
        self.skills = Skills(self)

    def command(self, provider=None):
        return dict(
            command=(HERE / "python.exe").as_posix(),
            args=["-I", "-B", "-u", (HERE / "server.py").as_posix(), "--provider", provider or self.provider],
            enabled=True,
            startup_timeout_sec=20,
            tool_timeout_sec=310,
        )

    def preference_info(self, agent, saved):
        content = agent or b""
        own = None
        if saved:
            legacy = saved.get("legacy") and saved["provider"] == "tavily"
            block = (migration.OLD_RULE if legacy else preference_text(saved["provider"])).encode()
            marker = b"<!-- tavily-key-manager begin -->" if legacy else BEGIN.encode()
            for candidate in (block, block.replace(b"\n", b"\r\n")):
                if content.count(candidate) == 1 and content.count(marker) == 1:
                    own = candidate
                    break
        rest = content.replace(own, b"", 1) if own else content
        match = re.search(
            rb"(?i)\btavily\b|\bexa\b|tavily_local|exa_local|research_switch_|"
            rb"research-switch:search|web search preferences|tavily-key-manager",
            rest,
        )
        policy = saved["provider"] if own else ("external" if match or saved else "auto")
        return policy, own, bool(match or (saved and not own))

    def inspect(self):
        raw = read(self.config)
        doc = cfg(raw).unwrap()
        receipt = read(self.receipt)
        saved = state(receipt, self.home, self.local)
        servers = doc.get("mcp_servers", {})
        check(isinstance(servers, dict), "无法安全解析 MCP 配置。")
        entry = servers.get(self.local)
        expected = self.command()
        managed = bool(saved) and (entry is None or entry == saved.get("entry"))
        custom = entry is not None and not managed
        active = isinstance(entry, dict) and entry.get("enabled", True) is True
        current = active and entry == expected
        conflicts = []
        # The path can contain a different provider name (e.g. a Windows user
        # named Exa). Only exempt an exact sibling launcher, never its name alone.
        if any(
            n != self.local and matches(self.provider, n, e)
            and not any(n == local and e == self.command(other)
                        for other, local in server.SERVER_IDS.items() if other != self.provider)
            for n, e in servers.items()
        ):
            conflicts.append("mcp")
        if plugin_conflict(doc, self.provider):
            conflicts.append("plugin")
        agent = read(self.agent)
        pref = read(self.pref_file)
        policy, block, locked = self.preference_info(agent, state(pref, self.home, "preference"))
        override = read(self.override)
        overridden = bool((override or b"").decode("utf-8-sig", errors="replace").strip())
        skills = self.skills.inspect(doc)
        upgrade, source = migration.preview(self)
        # Only a fingerprint is returned, never the user's original TOML or instructions.
        review = digest(
            json.dumps(
                [
                    self.provider,
                    str(self.home),
                    [
                        digest(x) if x is not None else None
                        for x in (raw, receipt, agent, override, pref, read(self.skills.receipt))
                    ],
                    skills,
                    conflicts,
                    upgrade, source,
                ],
                sort_keys=True,
            ).encode()
        )
        return dict(
            provider=self.provider,
            codex=str(self.home),
            local=self.local,
            current=current,
            active=active,
            custom=custom,
            managed=managed,
            conflicts=conflicts,
            preference=policy,
            prefOwned=bool(block),
            ruleConflict=locked or overridden,
            ruleOverride=overridden,
            upgrade=upgrade,
            review=review,
            tools=[tool["name"] for tool in server.CATALOG[self.provider]],
            **skills,
        )

    def test(self):
        batch = [
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-11-25",
                    "capabilities": {},
                    "clientInfo": {"name": "research-switch", "version": server.VERSION},
                },
            },
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
        ]
        expected = {t["name"] for t in server.CATALOG[self.provider]}
        command = self.command()
        proc = subprocess.run(
            [command["command"], *command["args"]],
            cwd=HERE,
            input=b"".join(json.dumps(obj).encode() + b"\n" for obj in batch),
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=12,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        try:
            responses = {v["id"]: v["result"] for v in map(json.loads, proc.stdout.splitlines())}
            ok = (
                not proc.returncode
                and responses[1]["serverInfo"]["name"] == self.local
                and responses[1]["serverInfo"]["version"] == server.VERSION
                and {t["name"] for t in responses[2]["tools"]} == expected
            )
        except (KeyError, ValueError, TypeError):
            ok = False
        check(ok, "本机服务握手失败，未启用该版本。")
        return f"{len(expected)}/{len(expected)}"

    def had_config(self, raw, before):
        # If the other registration created this file, either provider may
        # be the last one removed. Only ever remove a completely empty file.
        if raw is None:
            return False
        for provider, local in server.SERVER_IDS.items():
            if provider == self.provider or local not in before.get("mcp_servers", {}):
                continue
            try:
                other = state(read(server.data_dir(provider) / "mcp-install.dpapi"), self.home, local)
            except (Issue, OSError, ValueError):
                continue
            if other.get("had_config") is False and before["mcp_servers"][local] == other.get("entry"):
                return False
        return True

    def update_mcp(self, install, review):
        raw = read(self.config)
        receipt = read(self.receipt)
        doc = cfg(raw)
        before = doc.unwrap()
        saved = state(receipt, self.home, self.local)
        info = self.inspect()
        check(review == info["review"], "接入信息已变化，请刷新后重新确认。")
        check(not info["custom"], "该连接由外部工具管理或已被修改，未覆盖。")
        changes = []
        if install:
            check(not info["conflicts"], "发现重复的 MCP 或插件，请先解决冲突。")
            if "mcp_servers" not in doc:
                doc["mcp_servers"] = tomlkit.table(True)
            doc["mcp_servers"][self.local] = self.command()
            record = dict(
                home=str(self.home),
                owner=self.local,
                entry=self.command(),
                had_config=saved["had_config"] if saved else self.had_config(raw, before),
            )
            new_receipt = receipt if saved == record else encrypt(record)
        else:
            check(info["managed"], "没有可移除的托管连接。")
            servers = doc.get("mcp_servers")
            if servers is not None and self.local in servers:
                del servers[self.local]
                if not servers and isinstance(servers, tomlkit.items.Table) and servers.is_super_table():
                    del doc["mcp_servers"]
            new_receipt = None
            if info["preference"] == self.provider and info["prefOwned"]:
                changes.extend(self.preference_changes(False))
        after = dump(doc, raw)
        if not install and (raw is None or not saved.get("had_config")) and not after.strip():
            after = None
        # Compare all other servers and settings semantically before the write.
        check(
            self.unrelated(before) == self.unrelated(cfg(after).unwrap()), "检测到无关配置变化，未修改文件。"
        )
        changes.extend([(self.receipt, receipt, new_receipt), (self.config, raw, after)])
        commit(changes, self.test if install else None)
        return "mcp-installed" if install else "mcp-removed"

    def unrelated(self, doc):
        servers = doc.get("mcp_servers", {})
        servers.pop(self.local, None)
        if not servers:
            doc.pop("mcp_servers", None)
        return doc

    def preference_changes(self, enable):
        agent = read(self.agent)
        raw = read(self.pref_file)
        rec = state(raw, self.home, "preference")
        policy, own, conflict = self.preference_info(agent, rec)
        existing = agent or b""
        if enable:
            check(not conflict, "已存在用户搜索规则，未覆盖。")
            new = preference_text(self.provider).encode()
            if b"\r\n" in existing:
                new = new.replace(b"\n", b"\r\n")
            if own:
                updated = existing.replace(own, new, 1)
                rec.pop("legacy", None)
                rec["provider"] = self.provider
            else:
                separator = b"\r\n" if b"\r\n" in existing else b"\n"
                gap = separator * 2 if existing else b""
                updated = existing + gap + new
                rec = dict(
                    home=str(self.home),
                    owner="preference",
                    provider=self.provider,
                    had_agent=agent is not None,
                    gap=gap.decode(),
                )
            encrypted = encrypt(rec)
        else:
            check(own and policy == self.provider, "偏好规则已由外部修改，未删除。")
            whole = rec["gap"].encode() + own
            updated = existing.replace(whole if whole in existing else own, b"", 1)
            if not updated and not rec["had_agent"]:
                updated = None
            encrypted = None
        return [(self.agent, agent, updated), (self.pref_file, raw, encrypted)]

    def run(self, action, review=None):
        if action in WRITES:
            check(review and review == self.inspect()["review"], "接入信息已变化，请刷新后重新确认。")
        notice, remote = "", ""
        if action == "upgrade":
            notice = migration.upgrade(self, review)
        elif action in ("install", "uninstall"):
            notice = self.update_mcp(action == "install", review)
        elif action in ("preference-on", "preference-off"):
            enable = action == "preference-on"
            if enable:
                status = self.inspect()
                check(not status["ruleOverride"], "Codex 正在使用 AGENTS.override.md，未写入搜索偏好。")
                check(status["current"] and not status["conflicts"], "请先完成当前服务商的 MCP 接入。")
            changes = self.preference_changes(enable)
            check(review == self.inspect()["review"], "接入信息已变化，请刷新后重新确认。")
            commit(changes)
            notice = "preference-updated"
        elif action in ("offline", "github", "update-skills"):
            notice = self.skills.install(action, review)
        elif action == "remove-skills":
            notice = self.skills.remove()
        elif action == "check":
            remote = github.latest(self.provider)
            notice = "pinned" if remote == self.inspect()["revision"] else "upstream-changed"
        elif action == "test":
            notice = self.test()
        elif action != "inspect":
            raise Issue("未知组件操作。")
        return dict(self.inspect(), message=notice, upstream=remote)


def main():
    try:
        check(len(sys.argv) in (3, 4) and sys.argv[2] in server.PROVIDERS, "未知组件操作。")
        profile = Profile(sys.argv[2])
        return profile.run(sys.argv[1], sys.argv[3] if len(sys.argv) == 4 else None)
    except Issue as error:
        return {"error": str(error)}
    except PermissionError:
        return {"error": "没有配置目录读写权限，请检查当前 Windows 账户。"}
    except subprocess.TimeoutExpired:
        return {"error": "本地服务未及时响应，配置未切换。"}
    except Exception:
        return {"error": "操作失败，请检查配置语法、可用空间和文件权限。"}


if __name__ == "__main__":
    print(json.dumps(main(), ensure_ascii=True))
