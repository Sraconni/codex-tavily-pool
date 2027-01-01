import { locales } from "../src/i18n";
import { describe, expect, it } from "vitest";
import {
  balance,
  filterRows,
  isValid,
  keyState,
  mcpState,
  nextLabel,
  nextName,
  quota,
  skillState,
  totals,
  rotation,
  looksLikeKey,
} from "../src/lib/pool";
import type { KeyRow, Meter, Snapshot } from "../src/lib/api";
import { errorText } from "../src/lib/api";

const valid: Meter = {
  Time: 12,
  Status: "有效",
  Used: 10,
  Cap: 50,
  PlanUsed: 100,
  PlanCap: 1000,
  ExtraUsed: null,
  ExtraCap: null,
  Plan: "free",
};
const key: KeyRow = {
  id: "f".repeat(26),
  name: "密钥 01",
  enabled: true,
  suffix: "A8BC",
  calls: [3, 2, 0, 1, 1],
  until: 0,
  reason: "",
  meter: valid,
  team: "",
  activity: { lastStatus: "", lastUsed: 0, knownCost: 0, priced: 0 },
};

describe("usage", () => {
  it("distinguishes a shared cap from an individual one", () => {
    expect(balance(null, 12)).toBeNull();
    expect(quota(valid).visible?.left).toBe(40);
    expect(quota({ ...valid, Cap: null }).visible?.left).toBe(900);
    expect(quota({ ...valid, PlanUsed: 981 }).visible?.left).toBe(19);
    expect(quota({ ...valid, PlanUsed: 1000 }).exhausted).toBe(true);
    expect(quota({ ...valid, PlanUsed: 1000, ExtraCap: 100, ExtraUsed: 20 }).exhausted).toBe(false);
    expect(quota({ ...valid, PlanUsed: 1000, ExtraCap: 100, ExtraUsed: 97 }).visible?.left).toBe(3);
    expect(quota({ ...valid, PlanUsed: 999, ExtraCap: 100, ExtraUsed: 97 }).visible?.left).toBe(1);
    expect(quota({ ...valid, Cap: 10 }).exhausted).toBe(true);
    expect(quota({ ...valid, Cap: 10 }).visible?.left).toBe(0);
    expect(balance(1001, 1000)).toMatchObject({ left: 0, percent: 0 });
  });
  it("respects status, cooldown, and disabled state", () => {
    expect(isValid(key)).toBe(true);
    expect(keyState({ ...key, enabled: false }).label).toBe("disabled");
    expect(keyState({ ...key, until: 42 }, 41).label).toBe("cooldown");
    expect(keyState({ ...key, until: 42 }, 42).label).toBe("ready");
    expect(keyState({ ...key, meter: null }).label).toBe("unchecked");
    expect(keyState({ ...key, meter: { ...valid, Cap: 1 } }).label).toBe("exhausted");
    expect(nextLabel({ statsOnline: false } as Snapshot, 0, locales["zh-CN"])).toBe("统计不可用");
  });
  it("filters, names and totals", () => {
    const list = [key, { ...key, suffix: "2DA9", name: "Team", enabled: false, meter: null }];
    expect(filterRows(list, "8bc", "all")).toEqual([key]);
    expect(filterRows(list, "tea", "disabled")).toHaveLength(1);
    expect(filterRows(list, "team", "verified")).toHaveLength(0);
    expect(filterRows(list, "", "attention")).toHaveLength(0);
    expect(nextName(list, "密钥")).toBe("密钥 02");
    expect(
      totals({ keys: list, channels: ["search", "extract", "map", "crawl", "research"] } as Snapshot),
    ).toEqual([6, 4, 0, 2, 2]);
  });
});

it("never reflects keys or serialized IPC errors", () => {
  expect(errorText("HTTP tvly-should-not-show")).not.toContain("tvly");
  expect(errorText({ token: "private" })).not.toContain("private");
  expect(errorText("请先刷新接入信息。")).toBe("请先刷新接入信息。");
  expect(errorText("ABCDEF1234567890-1234")).not.toContain("ABCDEF");
  expect(errorText("请先刷新接入信息。secret")).not.toContain("secret");
  expect(looksLikeKey("1234abcd-abc0-4321-8888-abcd1234abcd")).toBe(true);
});

it("distinguishes external connections, collisions and partial skills", () => {
  const info = {
    owned: true,
    conflicts: [],
    skillConflicts: [],
    custom: true,
    managed: false,
    current: false,
    active: true,
    modified: false,
    missing: false,
    needsUpdate: false,
  };
  expect(skillState(info).label).toBe("installed");
  expect(mcpState(info).label).toBe("configConflict");
  expect(mcpState({ ...info, current: true }).label).toBe("external");
  expect(mcpState({ ...info, current: true, conflicts: ["plugin"] }).label).toBe("configConflict");
  expect(skillState({ ...info, missing: true }).label).toBe("repair");
  expect(skillState({ ...info, modified: true }).label).toBe("configConflict");
});

it("rotates each Exa tool separately and skips keys on cooldown", () => {
  const keys = ["a", "b", "c", "d"].map((id, i) => ({
    ...key,
    id,
    calls: [i, i + 1],
    meter: null,
    until: i === 1 ? 55 : 0,
    enabled: i !== 3,
  }));
  const data = {
    keys,
    provider: "exa",
    channels: ["search", "contents"],
    next: ["c", "a"],
    statsOnline: true,
    globalUntil: 0,
  } as Snapshot;
  expect(rotation(data, 0, 48).map((row) => row.id)).toEqual(["c", "a"]);
  expect(rotation(data, 1, 48).map((row) => row.id)).toEqual(["a", "c"]);
  expect(rotation(data, 0, 56).map((row) => row.id)).toEqual(["c", "a", "b"]);
  expect(totals(data)).toEqual([6, 10]);
  expect(rotation({ ...data, statsOnline: false }, 0, 56)).toEqual([]);
  expect(rotation({ ...data, globalUntil: 61 }, 1, 60)).toEqual([]);
  expect(keyState({ ...keys[0], activity: { ...key.activity, lastStatus: "ok" } }).label).toBe("ready");
});
