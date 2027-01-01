import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { locales } from "../src/i18n";
import { englishNotice, nativeEnglish } from "../src/i18n/native";
import { meterStatus, nextLabel, nextName } from "../src/lib/pool";
import type { KeyRow, Snapshot } from "../src/lib/api";

const zh = locales["zh-CN"];
const { en } = locales;
describe("localization", () => {
  it("covers the same messages, handles plural forms and formats dates locally", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
    for (const value of Object.values(en)) {
      if (typeof value === "string") expect(value).not.toMatch(/\p{Script=Han}/u);
    }
    expect(en.importResult(1, 0)).toContain("1 key.");
    expect(en.importResult(2, 1)).toContain("2 keys.");
    expect(en.importBody(1, 2)).toContain("1 new key.");
    expect(en.number(1623.25)).toBe("1,623.25");
    const time = new Date(2024, 3, 26, 17, 30).valueOf() / 1000;
    expect(zh.timestamp(time)).toBe("04-26 17:30");
    expect(en.timestamp(time)).toBe("Apr 26 17:30");
    expect(en.timestamp(NaN)).toBe("—");
  });
  it("uses client wording for shared actions and names Codex for changes to its profile", () => {
    for (const t of [zh, en]) {
      const restart = [
        t.mcpInstalled,
        t.mcpRemoved,
        t.keepData,
        t.skillsInstalled,
        t.skillsUpdated,
        t.skillsRemoved,
      ];
      for (const message of restart) {
        expect(message).toContain(t === zh ? "重启客户端" : "Restart your client");
      }
      expect(t.viewClients).toContain(t.clients);
      expect(t.checkSettings).toContain(t.clients);
      for (const message of [t.inspecting, t.prefUpdated, t.disabledGuides, ...restart]) {
        expect(message).not.toMatch(/Codex|Claude Code|AI agents?|AI 智能体/i);
      }
      expect(t.deployInfo("server", "config.toml")).toContain("Codex");
      expect(t.uninstallHelp("server")).toContain("Codex");
      expect(t.upgradeBody).toContain("Codex");
    }
  });
  it("translates all stored meter statuses without interpreting names as messages", () => {
    const states = [
      "有效",
      "无效",
      "无权限",
      "额度受限",
      "请求受限",
      "服务异常",
      "超时",
      "网络异常",
      "响应异常",
    ];
    for (const state of states) {
      expect(zh[meterStatus(state)]).toBe(state);
      expect(en[meterStatus(state)]).not.toMatch(/\p{Script=Han}/u);
    }
    expect(en[meterStatus("__proto__")]).toBe("Bad response");
    const keys = [{ name: "暂无可用", id: "a" }, { name: "Key 01" }, { name: "密钥 02" }] as KeyRow[];
    const data = { keys, statsOnline: true, globalUntil: 0, next: ["a", null, null, null, null] } as Snapshot;
    expect(nextLabel(data, 0, en)).toBe("暂无可用");
    expect(nextLabel(data, 1, en)).toBe("None available");
    expect(nextName(keys, en.keyPrefix)).toBe("Key 02");
    expect(nextName(keys, zh.keyPrefix)).toBe("密钥 01");
  });
  it("only translates supported native errors with bounded parameters", () => {
    expect(englishNotice("第 12 行不是完整密钥，未导入任何内容。")).toContain("line 12");
    expect(englishNotice("没有可新增的密钥。已跳过 4 个重复项。")).toContain("skipped: 4");
    expect(englishNotice("GitHub 返回 HTTP 502，未安装。请检查网络后重试。")).toContain("HTTP 502");
    expect(englishNotice("unknown unsafe payload")).toBe(en.notice("操作未完成，请刷新后重试。"));
    expect(englishNotice("请输入完整的 Exa API Key。")).toContain("Exa");
    expect(en.usd(0.0045)).toBe("$0.0045");
    expect(zh.nextTool(zh.contents)).toBe("下次网页读取");
  });
  it("keeps fixed Rust and Python feedback covered as the native protocol evolves", () => {
    const sources = ["commands", "vault", "storage", "usage", "health", "runtime"]
      .map((file) => `src-tauri/src/${file}.rs`)
      .concat([
        "mcp/manage.py",
        "mcp/github.py",
        "mcp/local_files.py",
        "mcp/skill_manager.py",
        "mcp/migration.py",
      ]);
    for (const [message, translation] of Object.entries(nativeEnglish)) {
      expect(englishNotice(message)).toBe(translation);
      expect(translation).not.toMatch(/\p{Script=Han}/u);
    }
    for (const file of sources) {
      const src = readFileSync(file, "utf8");
      // Parameterized fragments are exercised as complete messages above.
      for (const [, message] of src.matchAll(/["']([^'"\n{}]*。)["']/gu)) {
        if (!message || message.startsWith("。") || message.startsWith(" 把") || message.startsWith("）"))
          continue;
        expect(nativeEnglish, file).toHaveProperty([message]);
      }
    }
  });
});
