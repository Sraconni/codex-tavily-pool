import type { Dictionary } from "../i18n/zh-CN";
import type { ComponentInfo, KeyRow, Meter, Snapshot } from "./api";
import { now, sum } from "./utils";

export const filters = [
  "all",
  "enabled",
  "disabled",
  "unchecked",
  "verified",
  "cooldown",
  "attention",
] as const;
export type Filter = (typeof filters)[number];

export function balance(used?: number | null, cap?: number | null) {
  if (used == null || cap == null) return null;
  const left = Math.max(0, cap - used);
  const percent = cap > 0 ? Math.min(100, Math.round((left / cap) * 100)) : 0;
  return { left, cap, used, percent };
}

export function quota(meter: Meter | null) {
  const key = balance(meter?.Used, meter?.Cap);
  const plan = balance(meter?.PlanUsed, meter?.PlanCap);
  const extra = balance(meter?.ExtraUsed, meter?.ExtraCap);
  const exhausted = key?.left === 0 || (plan?.left === 0 && !extra?.left);
  // Do not merge included and pay-as-you-go credits into a single quota.
  const account = plan?.left === 0 && extra?.left ? extra : plan;
  const shared = !key || (account != null && account.left < key.left);
  const visible = shared ? account : key;
  return { key, plan, extra, visible, exhausted, shared };
}

export function isValid(key: KeyRow) {
  return key.meter?.Status === "有效" && !quota(key.meter).exhausted;
}

// Status codes in manager-usage.dpapi predate the bilingual UI.
const storedStates = {
  有效: "valid",
  无效: "invalid",
  无权限: "forbidden",
  额度受限: "creditLimit",
  请求受限: "rateLimited",
  服务异常: "serverError",
  超时: "timeout",
  网络异常: "networkError",
  响应异常: "badResponse",
} as const;
export function meterStatus(value?: string) {
  if (!value || !Object.hasOwn(storedStates, value)) return "badResponse";
  return storedStates[value as keyof typeof storedStates];
}

const recentStates = {
  ok: "ready",
  partial: "partial",
  auth: "invalid",
  denied: "forbidden",
  budget: "creditLimit",
  rate: "rateLimited",
  unavailable: "serverError",
  bad_input: "invalidRequest",
  pending: "pendingCall",
} as const;
export function recentState(status: string) {
  return Object.hasOwn(recentStates, status) ? recentStates[status as keyof typeof recentStates] : "noCalls";
}

export function keyState(key: KeyRow, time = now(), supportsUsage = true) {
  if (!key.enabled) return { label: "disabled", tone: "muted" } as const;
  if (key.until > time) return { label: "cooldown", tone: "amber" } as const;
  if (!key.meter && key.activity?.lastStatus) {
    const label = recentState(key.activity.lastStatus);
    const tone = label === "ready" ? "green" : label === "invalid" ? "danger" : "amber";
    return { label, tone } as const;
  }
  if (!key.meter) return { label: supportsUsage ? "unchecked" : "enabled", tone: "muted" } as const;
  if (key.meter.Status !== "有效")
    return {
      label: meterStatus(key.meter.Status),
      tone: ["无效", "无权限"].includes(key.meter.Status) ? "danger" : "amber",
    };
  if (quota(key.meter).exhausted) return { label: "exhausted", tone: "amber" } as const;
  return { label: "ready", tone: "green" } as const;
}

export function filterRows(keys: KeyRow[], query: string, filter: Filter, time = now()) {
  const needle = query.trim().toLowerCase();
  return keys.filter((k) => {
    if (!k.name.toLowerCase().includes(needle) && !k.suffix.toLowerCase().includes(needle)) return false;
    switch (filter) {
      case "enabled":
        return k.enabled;
      case "disabled":
        return !k.enabled;
      case "unchecked":
        return !k.meter;
      case "verified":
        return isValid(k);
      case "cooldown":
        return k.until > time;
      case "attention":
        return (
          k.until > time ||
          (k.meter ? !isValid(k) : !!k.activity?.lastStatus && k.activity.lastStatus !== "ok")
        );
      default:
        return true;
    }
  });
}

const cooldownReasons = {
  authentication: "authFailed",
  "individual limit": "individualLimit",
  "plan or unconfirmed limit": "sharedLimit",
  "paygo cap": "payGoLimit",
  "rate limit": "tooFrequent",
  "team limit": "teamLimit",
  "service unavailable": "unavailable",
} as const;
export function cooldownReason(tag: string) {
  return Object.hasOwn(cooldownReasons, tag)
    ? cooldownReasons[tag as keyof typeof cooldownReasons]
    : "temporaryPause";
}

export function totals(data: Snapshot) {
  return data.channels.map((_, i) => sum(data.keys.map((key) => key.calls[i])));
}

// Display the same cyclic order as the local MCP, including cooldowns and the saved pointer.
export function rotation(data: Snapshot, index: number, time = now()) {
  if (!data.statsOnline || data.globalUntil > time) return [];
  const keys = data.keys.filter((key) => key.enabled && key.until <= time);
  const start = keys.findIndex((k) => k.id === data.next[index]);
  return start < 0 ? [] : keys.slice(start).concat(keys.slice(0, start));
}
export function nextLabel(
  data: Snapshot,
  channel: number,
  t: Pick<Dictionary, "statsOffline" | "serverPaused" | "noneReady">,
) {
  if (!data.statsOnline) return t.statsOffline;
  if (data.globalUntil > now()) return t.serverPaused;
  return data.keys.find((k) => k.id === data.next[channel])?.name ?? t.noneReady;
}
export function looksLikeKey(value: string) {
  return /tvly-|[a-z0-9_.-]{32,}/i.test(value);
}

export function nextName(keys: KeyRow[], prefix: string) {
  let n = 1;
  const candidate = () => prefix + " " + String(n).padStart(2, "0");
  while (keys.some((k) => k.name === candidate())) n++;
  return candidate();
}
export function mcpState(
  info: Pick<ComponentInfo, "conflicts" | "custom" | "current" | "managed" | "active">,
) {
  if (info.conflicts.length || (info.custom && !info.current))
    return { label: "configConflict", tone: "danger" } as const;
  if (info.current) return { label: info.custom ? "external" : "enabled", tone: "green" } as const;
  if (info.managed) return { label: info.active ? "updatable" : "inactive", tone: "amber" } as const;
  return { label: "notInstalled", tone: "muted" } as const;
}

export function skillState(
  info: Pick<ComponentInfo, "skillConflicts" | "modified" | "missing" | "needsUpdate" | "owned">,
) {
  if (info.skillConflicts.length || info.modified)
    return { label: "configConflict", tone: "danger" } as const;
  if (info.missing) return { label: "repair", tone: "amber" } as const;
  if (info.needsUpdate) return { label: "updatable", tone: "amber" } as const;
  if (info.owned) return { label: "installed", tone: "green" } as const;
  return { label: "notInstalled", tone: "muted" } as const;
}
