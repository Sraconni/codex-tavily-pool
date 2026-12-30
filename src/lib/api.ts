import type { Language } from "../i18n";
import { invoke } from "@tauri-apps/api/core";

export type ChannelValues<T> = [T, T, T, T, T];
export type Meter = {
  Time: number;
  Status: string;
  Used: number | null;
  Cap: number | null;
  PlanUsed: number | null;
  PlanCap: number | null;
  ExtraUsed: number | null;
  ExtraCap: number | null;
  Plan: string | null;
};
export type KeyRow = {
  id: string;
  name: string;
  suffix: string;
  enabled: boolean;
  calls: ChannelValues<number>;
  until: number;
  reason: string;
  meter: Meter | null;
};
export type Snapshot = {
  revision: string;
  keys: KeyRow[];
  next: ChannelValues<string | null>;
  globalUntil: number;
  globalReason: string;
  statsOnline: boolean;
  waitUntil: number;
  cacheWarning: boolean;
  legacy: boolean;
};
export type ComponentInfo = {
  message: string;
  codex: string;
  found: number;
  version: string;
  installed: boolean;
  manual: number;
  present: string[];
  active: boolean;
  current: boolean;
  custom: boolean;
  managed: boolean;
  migrate: boolean;
  stale: boolean;
  muted: boolean;
  prefer: boolean;
  pref_owned: boolean;
  owned: boolean;
  cleanup: boolean;
  release: string;
  bundled: string;
  available: string;
  target: string;
  market: boolean;
  web: boolean;
  conflicts: number;
};
export type SetupAction =
  | "inspect"
  | "test"
  | "install"
  | "install-prefer"
  | "uninstall"
  | "clean-runtime"
  | "github"
  | "github-switch"
  | "offline"
  | "finish"
  | "check"
  | "remove-skills"
  | "preference-on"
  | "preference-off"
  | `update-${string}`;
export type Change =
  | { kind: "add"; name: string; enabled: boolean; token: string }
  | { kind: "edit"; id: string; name: string; enabled: boolean; token: string | null }
  | { kind: "toggle"; id: string; enabled: boolean }
  | { kind: "delete"; id: string };
export type Profile = { data: string; isolated: boolean };
export type ImportPreview = { receipt: string; count: number; skipped: number };

export const api = {
  openAboutLink: (url: string) => invoke<boolean>("open_about_link", { url }),
  profile: () => invoke<Profile>("profile"),
  snapshot: () => invoke<Snapshot>("snapshot"),
  change: (revision: string, change: Change) => invoke<Snapshot>("change_key", { revision, change }),
  chooseImport: (revision: string, language: Language) =>
    invoke<ImportPreview | null>("choose_import", { revision, language }),
  finishImport: (receipt: string, accept: boolean) =>
    invoke<Snapshot | null>("finish_import", { receipt, accept }),
  check: (revision: string, id: string) =>
    invoke<{ snapshot: Snapshot; completed: boolean }>("check_key", { revision, id }),
  stop: () => invoke<void>("stop_check"),
  component: (action: SetupAction) => invoke<ComponentInfo>("component", { action }),
};

export function errorText(error: unknown) {
  // Native errors are short, fixed messages. Never reflect IPC payloads, HTTP errors or tokens.
  if (error === "请输入以 tvly- 开头的完整 Tavily API Key。") return error;
  if (typeof error === "string" && !/tvly-|[{}<>]/i.test(error) && error.length <= 190) return error;
  return "操作未完成，请刷新后重试。";
}
