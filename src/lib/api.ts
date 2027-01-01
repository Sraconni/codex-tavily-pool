import { knownNotice } from "../i18n/native";
import type { Language } from "../i18n";
import { invoke } from "@tauri-apps/api/core";

export const providers = ["tavily", "exa"] as const;
export type Provider = (typeof providers)[number];
export type Tool = "search" | "extract" | "map" | "crawl" | "research" | "contents";
export type ProviderPage = "pool" | "statistics" | "mcp" | "skills";
type Service = {
  name: string;
  pages: readonly ProviderPage[];
  tools: Partial<Record<Tool, string>>;
  usage: boolean;
};
export const services: Record<Provider, Service> = {
  tavily: {
    name: "Tavily",
    pages: ["pool", "statistics", "mcp", "skills"],
    tools: {
      search: "tavily_search",
      extract: "tavily_extract",
      map: "tavily_map",
      crawl: "tavily_crawl",
      research: "tavily_research",
    },
    usage: true,
  },
  exa: {
    name: "Exa",
    pages: ["pool", "statistics", "mcp", "skills"],
    tools: { search: "web_search_exa", contents: "web_fetch_exa" },
    usage: false,
  },
};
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
  team: string;
  calls: number[];
  activity: { lastUsed: number; lastStatus: string; knownCost: number; priced: number };
  until: number;
  reason: string;
  meter: Meter | null;
};
export type Snapshot = {
  provider: Provider;
  channels: Tool[];
  revision: string;
  keys: KeyRow[];
  next: (string | null)[];
  globalUntil: number;
  globalReason: string;
  statsOnline: boolean;
  waitUntil: number;
  cacheWarning: boolean;
};
export type ComponentInfo = {
  upgrade?: "" | "available" | "conflict" | "invalid" | "resume";
  message: string;
  codex: string;
  provider: Provider;
  local: string;
  active: boolean;
  current: boolean;
  custom: boolean;
  managed: boolean;
  conflicts: ("mcp" | "plugin")[];
  preference: "auto" | Provider | "external";
  prefOwned: boolean;
  ruleConflict: boolean;
  ruleOverride: boolean;
  review: string;
  tools: string[];
  skillDir: string;
  owned: boolean;
  present: string[];
  skillConflicts: string[];
  modified: boolean;
  missing: boolean;
  needsUpdate: boolean;
  repairFromGithub: boolean;
  release: string;
  bundled: string;
  names: string[];
  requires: Partial<Record<string, string[]>>;
  disabledSkills: string[];
  revision: string;
  repo: string;
  upstream: string;
};
export type SetupAction =
  | "inspect"
  | "upgrade"
  | "test"
  | "install"
  | "uninstall"
  | "github"
  | "offline"
  | "check"
  | "remove-skills"
  | "preference-on"
  | "preference-off"
  | "update-skills";
export type Change =
  | { kind: "add"; team: string; name: string; enabled: boolean; token: string }
  | { kind: "edit"; team: string; id: string; name: string; enabled: boolean; token: string | null }
  | { kind: "toggle"; id: string; enabled: boolean }
  | { kind: "move"; id: string; position: number }
  | { kind: "setNext"; id: string; channel: Tool }
  | { kind: "delete"; id: string };
export type Profile = { data: string; isolated: boolean };
export type ImportPreview = { receipt: string; count: number; skipped: number };

export const api = {
  openAboutLink: (url: string) => invoke<boolean>("open_about_link", { url }),
  profile: () => invoke<Profile>("profile"),
  snapshot: (provider: Provider) => invoke<Snapshot>("snapshot", { provider }),
  change: (provider: Provider, revision: string, change: Change) =>
    invoke<Snapshot>("change_key", { provider, revision, change }),
  chooseImport: (provider: Provider, revision: string, language: Language) =>
    invoke<ImportPreview | null>("choose_import", { provider, revision, language }),
  finishImport: (receipt: string, accept: boolean) =>
    invoke<Snapshot | null>("finish_import", { receipt, accept }),
  check: (provider: Provider, revision: string, id: string) =>
    invoke<{ snapshot: Snapshot; completed: boolean }>("check_key", { provider, revision, id }),
  stop: () => invoke<void>("stop_check"),
  component: (provider: Provider, action: SetupAction, review?: string) =>
    invoke<ComponentInfo>("component", { provider, action, review }),
};

export function errorText(error: unknown) {
  return knownNotice(error) ? error : "操作未完成，请刷新后重试。";
}
