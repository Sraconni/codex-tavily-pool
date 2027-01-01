import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  api,
  errorText,
  type Change,
  type Provider,
  type ProviderPage,
  services,
  type ImportPreview,
  type KeyRow,
  type Profile,
  type SetupAction,
  type Snapshot,
} from "@/lib/api";
import type { Language, Locale } from "@/i18n";
import { locales } from "@/i18n";
import { isValid, meterStatus } from "@/lib/pool";
import { useIntegrations } from "./useIntegrations";
import { now } from "@/lib/utils";

export type Page = ProviderPage | "clients" | "settings";
type Toast = { message: (t: Locale) => string; warning: boolean };
export type ConfirmSetup = {
  kind: "setup";
  title: string;
  body: string;
  action: SetupAction;
  provider: Provider;
  review: string;
  accept: string;
  danger?: boolean;
};
export type DialogState =
  | { kind: "add" | "help" }
  | { kind: "license"; document: "gpl" | "thirdParty" }
  | { kind: "edit" | "delete" | "last" | "usage"; key: KeyRow }
  | { kind: "import"; preview: ImportPreview }
  | ConfirmSetup;
type Progress = { id: string; done: number; total: number; wait: number; stopping: boolean };

export function useManager(language: Language) {
  const [data, setData] = useState<Snapshot>();
  const [profile, setProfile] = useState<Profile>();
  const [vaultError, setVaultError] = useState("");
  const [provider, setProvider] = useState<Provider>("tavily");
  const service = services[provider];
  const { connections, errors, lastAction, setupAction, configuring, run } = useIntegrations();
  const info = connections[provider];
  const [tools, setTools] = useState({ tavily: 0, exa: 0 });
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [problem, setProblem] = useState("");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [working, setWorking] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [reveal, setReveal] = useState<{ id: string } | null>(null);
  const [page, showPage] = useState<Page>("pool");
  const epoch = useRef(0);
  const reading = useRef<symbol | null>(null);
  const locked = useRef(false);
  const stopping = useRef(false);
  const notify = useCallback(
    (message: Toast["message"], warning = false) => setToast({ message, warning }),
    [],
  );

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), toast.warning ? 6000 : 3000);
    return () => clearTimeout(id);
  }, [toast]);

  // Ignore responses from reads started before a dialog, save or batch.
  const refresh = useCallback(
    async (manual = false) => {
      if (locked.current || reading.current) return;
      const request = Symbol();
      reading.current = request;
      const start = epoch.current;
      if (manual) setRefreshing(true);
      try {
        const view = await api.snapshot(provider);
        if (start !== epoch.current) return;
        setData((old) => (old && JSON.stringify(old) === JSON.stringify(view) ? old : view));
        setVaultError("");
        if (manual) notify((t) => t.refreshed);
      } catch (err) {
        if (start === epoch.current) setVaultError(errorText(err));
      } finally {
        if (reading.current === request) {
          reading.current = null;
          setRefreshing(false);
        }
      }
    },
    [notify, provider],
  );

  const component = useCallback(
    async (action: SetupAction, target: Provider = provider, review?: string) => {
      const ran = await run(action, target, review);
      if (ran && action === "upgrade") {
        if (ran.error) {
          const reason = ran.error;
          notify((t) => t.notice(reason), true);
        } else {
          notify((t) => (ran.message === "upgrade-reset" ? t.upgradeReset : t.upgraded));
        }
      }
      if (ran && review) setDialog((d) => (d?.kind === "setup" ? null : d));
    },
    [run, provider, notify],
  );

  function setPage(next: Page, target: Provider = provider) {
    if (
      dialog ||
      (target !== provider && locked.current) ||
      (configuring.current && setupAction !== "inspect")
    )
      return;
    if (target !== provider) {
      epoch.current++;
      reading.current = null;
      setData(undefined);
      setVaultError("");
      setRefreshing(false);
      setReveal(null);
      setToast(null);
      setProvider(target);
    }
    showPage(next);
    if (next === "mcp" || next === "skills" || next === "clients" || next === "settings")
      void component("inspect", target);
  }

  useEffect(() => {
    void api
      .profile()
      .then(setProfile)
      .catch((err) => notify((t) => t.notice(errorText(err)), true));
    void run("inspect", "tavily");
    const stop = listen("setup-busy", () => notify((t) => t.busy, true));
    return () => {
      void stop.then((unlisten) => unlisten());
    };
  }, [run, notify]);

  useEffect(() => {
    if (dialog || working || progress) return;
    const sync = () => {
      if (!document.hidden) void refresh();
    };
    sync();
    const id = window.setInterval(sync, 3000);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("focus", sync);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("focus", sync);
    };
  }, [refresh, dialog, working, !!progress]);

  function open(next: DialogState) {
    epoch.current++;
    setToast(null);
    setProblem("");
    setDialog(next);
  }

  const legacy = connections.tavily?.upgrade;
  const offerUpgrade = useCallback(() => {
    const target = connections.tavily;
    if (!target || (legacy !== "available" && legacy !== "resume")) return;
    const t = locales[language];
    open({
      kind: "setup",
      title: legacy === "resume" ? t.resumeUpgrade : t.upgradeTitle,
      body: t.upgradeBody,
      accept: legacy === "resume" ? t.resumeUpgrade : t.upgradeAccept,
      action: "upgrade",
      provider: "tavily",
      review: target.review,
    });
  }, [connections.tavily, legacy, language]);

  const offered = useRef(false);
  useEffect(() => {
    // Only interrupt the initial, empty view. Settings keeps a manual retry.
    if (offered.current || !connections.tavily) return;
    offered.current = true;
    if (dialog || working || progress || page !== "pool" || provider !== "tavily") return;
    if (legacy === "resume") return offerUpgrade();
    if (legacy !== "available") return;
    try {
      if (localStorage.getItem("tavily-upgrade-offered")) return;
      localStorage.setItem("tavily-upgrade-offered", "1");
    } catch {
      /* Settings remains available if storage is disabled. */
    }
    offerUpgrade();
  }, [legacy, offerUpgrade, connections.tavily, dialog, working, progress, page, provider]);

  function close() {
    if (working || (dialog?.kind === "setup" && configuring.current)) return;
    if (dialog?.kind === "import") void api.finishImport(dialog.preview.receipt, false).catch(() => {});
    setDialog(null);
    setProblem("");
  }

  function begin() {
    if (!data || locked.current || vaultError) return false;
    locked.current = true;
    epoch.current++;
    setWorking(true);
    setProblem("");
    return true;
  }

  function finish() {
    locked.current = false;
    setWorking(false);
  }

  async function change(edit: Change) {
    if (!data || !begin()) return;
    try {
      const after = await api.change(provider, data.revision, edit);
      setData(after);
      if (edit.kind === "add" || edit.kind === "edit") {
        const position =
          edit.kind === "add" ? after.keys.length - 1 : data.keys.findIndex((k) => k.id === edit.id);
        const key = after.keys[position];
        if (key) setReveal({ id: key.id });
      }
      setDialog(null);
      const result =
        edit.kind === "delete"
          ? "deleted"
          : edit.kind === "add"
            ? "added"
            : edit.kind === "move"
              ? "orderSaved"
              : edit.kind === "setNext"
                ? "nextSaved"
                : edit.kind === "edit"
                  ? "changesSaved"
                  : edit.enabled
                    ? "keyEnabled"
                    : "keyDisabled";
      notify((t) => t[result]);
    } catch (err) {
      if (dialog) setProblem(locales[language].notice(errorText(err)));
      else notify((t) => t.notice(errorText(err)), true);
    } finally {
      finish();
    }
  }

  function toggle(key: KeyRow) {
    if (key.enabled && data?.keys.filter((k) => k.enabled).length === 1) open({ kind: "last", key });
    else void change({ kind: "toggle", id: key.id, enabled: !key.enabled });
  }

  async function chooseImport() {
    if (!data || !begin()) return;
    try {
      const preview = await api.chooseImport(provider, data.revision, language);
      if (preview) open({ kind: "import", preview });
    } catch (err) {
      notify((t) => t.notice(errorText(err)), true);
    } finally {
      finish();
    }
  }

  async function acceptImport(preview: ImportPreview) {
    if (!begin()) return;
    try {
      const result = await api.finishImport(preview.receipt, true);
      if (result) {
        setData(result);
        setReveal({ id: result.keys[result.keys.length - preview.count].id });
        notify((t) => t.importResult(preview.count, preview.skipped));
      }
    } catch (err) {
      notify((t) => t.notice(errorText(err)), true);
    } finally {
      setDialog(null);
      finish();
    }
  }

  function stopCheck() {
    stopping.current = true;
    setProgress((p) => p && { ...p, stopping: true });
    void api.stop().catch(() => {});
  }

  async function check(single?: KeyRow) {
    if (!service.usage || !data || !begin()) return;
    stopping.current = false;
    let done = 0,
      valid = 0,
      result = data;
    const list = single
      ? [single]
      : [...data.keys].sort((a, b) => (a.meter?.Time ?? 0) - (b.meter?.Time ?? 0));
    const total = list.length;
    const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    try {
      while (done < total && !stopping.current) {
        const id = list[done].id;
        const wait = Math.max(0, result.waitUntil - now());
        setProgress({ id, done, total, wait, stopping: false });
        if (wait) {
          await delay(500);
          continue;
        }
        const checked = await api.check(provider, data.revision, id);
        result = checked.snapshot;
        setData(result);
        if (checked.completed) {
          done++;
          const row = result.keys.find((k) => k.id === id);
          if (row && isValid(row)) valid++;
          if (done < total) await delay(300);
        }
      }
      if (!stopping.current) {
        const row = single && result.keys.find((k) => k.id === single.id);
        const status = row?.meter?.Status;
        notify(
          (t) =>
            row
              ? `${row.name} · ${status === "有效" && !valid ? t.noCredits : t[meterStatus(status)]}`
              : t.checkedResult(done, valid),
          valid < done,
        );
      }
    } catch (err) {
      if (!stopping.current) notify((t) => t.notice(errorText(err)), true);
    } finally {
      if (stopping.current) notify((t) => t.stoppedResult(done, total));
      setProgress(null);
      finish();
    }
  }

  return {
    data,
    profile,
    vaultError,
    refresh,
    refreshing,
    info,
    setupAction,
    setupError: errors[provider],
    legacy,
    offerUpgrade,
    connections,
    errors,
    lastAction,
    component,
    page,
    setPage,
    service,
    provider,
    selectProvider: (id: Provider) => {
      if (id === provider) return;
      const next =
        page !== "settings" && page !== "clients" && services[id].pages.includes(page) ? page : "pool";
      setPage(next, id);
    },
    toolIndex: tools[provider],
    setTool: (index: number) => setTools((prev) => ({ ...prev, [provider]: index })),
    navigationLocked: !!setupAction && setupAction !== "inspect",
    dialog,
    open,
    close,
    change,
    toggle,
    chooseImport,
    acceptImport,
    working,
    progress,
    stopCheck,
    check,
    problem,
    setProblem,
    toast,
    notify,
    reveal,
    clearReveal: () => setReveal(null),
  };
}

export type Manager = ReturnType<typeof useManager>;
