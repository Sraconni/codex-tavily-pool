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
  it("translates native messages with variable fields and combined cleanup notices", () => {
    expect(englishNotice("内置服务握手成功，工具 5/5。可读取 1 把启用密钥。")).toBe(
      "Local handshake successful. 5/5 tools verified. 1 enabled key accessible.",
    );
    expect(englishNotice("内置服务握手成功，工具 5/5。尚无启用的密钥。")).toContain("No keys are enabled");
    expect(englishNotice("第 12 行不是完整密钥，未导入任何内容。")).toContain("line 12");
    expect(englishNotice("没有可新增的密钥。已跳过 4 个重复项。")).toContain("skipped: 4");
    expect(englishNotice("已安装 6 个官方 Skills（2.4.3）。请重新打开 Codex 以加载。")).toContain("2.4.3");
    expect(englishNotice("GitHub 有新提交 012defab。请确认版本后更新。")).toContain("012defab");
    expect(englishNotice("GitHub 返回 HTTP 502，未安装。请检查网络后重试。")).toContain("HTTP 502");
    expect(
      englishNotice(
        "本地 MCP 已卸载。已保留手动编辑的搜索偏好。请完全退出并重新打开 Codex。旧缓存暂时保留，请退出 Codex 后清理。",
      ),
    ).toBe(
      "Local MCP uninstalled. Your edited search preference was kept. Quit and reopen Codex. Previous cache retained. Quit Codex before cleanup.",
    );
    expect(englishNotice("unknown unsafe payload")).toBe(en.notice("操作未完成，请刷新后重试。"));
  });
  it("keeps fixed Rust and Python feedback covered as the native protocol evolves", () => {
    const sources = ["commands", "vault", "storage", "usage", "health", "runtime"]
      .map((file) => `src-tauri/src/${file}.rs`)
      .concat(["mcp/manage.py", "mcp/github.py", "mcp/market.py"]);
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
