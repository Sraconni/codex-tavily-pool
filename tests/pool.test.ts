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
} from "../src/lib/pool";
import type { KeyRow, Meter, Snapshot, ComponentInfo } from "../src/lib/api";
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
    expect(totals(list)).toEqual([6, 4, 0, 2, 2]);
  });
});

it("never reflects keys or serialized IPC errors", () => {
  expect(errorText("HTTP tvly-should-not-show")).not.toContain("tvly");
  expect(errorText({ token: "private" })).not.toContain("private");
  expect(errorText("密钥库不可用")).toBe("密钥库不可用");
});

it("prioritizes migration and custom component status", () => {
  const info = { owned: true, manual: 6, market: true, custom: true, managed: true } as ComponentInfo;
  expect(skillState(info).label).toBe("marketplace");
  expect(mcpState(info).label).toBe("configConflict");
  expect(skillState({ ...info, cleanup: true }).label).toBe("pendingCleanup");
  expect(mcpState({ ...info, custom: false, migrate: true }).label).toBe("legacy");
});
