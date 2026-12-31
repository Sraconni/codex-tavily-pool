import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  api,
  errorText,
  type Change,
  type ComponentInfo,
  type ImportPreview,
  type KeyRow,
  type Profile,
  type SetupAction,
  type Snapshot,
} from "@/lib/api";
import type { Language, Locale } from "@/i18n";
import { locales } from "@/i18n";
import { isValid, meterStatus } from "@/lib/pool";
import { now } from "@/lib/utils";

export type Page = "pool" | "statistics" | "mcp" | "skills" | "settings";
type Toast = { message: (t: Locale) => string; warning: boolean };
export type ConfirmSetup = {
  kind: "setup";
  title: string;
  body: string;
  action: SetupAction;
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
  const [info, setInfo] = useState<ComponentInfo>();
  const [setupAction, setSetupAction] = useState<SetupAction | null>(null);
  const [setupError, setSetupError] = useState("");
  const [lastAction, setLastAction] = useState<SetupAction | null>(null);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [problem, setProblem] = useState("");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [working, setWorking] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [reveal, setReveal] = useState<{ id: string } | null>(null);
  const [page, setPage] = useState<Page>("pool");
  const epoch = useRef(0);
  const reading = useRef(false);
  const locked = useRef(false);
  const configuring = useRef(false);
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
      reading.current = true;
      const start = epoch.current;
      if (manual) setRefreshing(true);
      try {
        const view = await api.snapshot();
        if (start !== epoch.current) return;
        setData((old) => (old && JSON.stringify(old) === JSON.stringify(view) ? old : view));
        setVaultError("");
        if (manual) notify((t) => t.refreshed);
      } catch (err) {
        if (start === epoch.current) setVaultError(errorText(err));
      } finally {
        reading.current = false;
        setRefreshing(false);
      }
    },
    [notify],
  );

  const component = useCallback(async (action: SetupAction) => {
    if (configuring.current) return;
    configuring.current = true;
    setSetupAction(action);
    setSetupError("");
    try {
      const result = await api.component(action);
      setInfo(result);
      setLastAction(action);
      setDialog((d) => (d?.kind === "setup" ? null : d));
    } catch (err) {
      const message = errorText(err);
      setSetupError(message);
      setLastAction(action);
      if (action === "inspect") setInfo(undefined);
      else {
        // A completed migration can leave only the cache cleanup pending.
        // Never repeat the mutation when refreshing after an error.
        try {
          setInfo(await api.component("inspect"));
        } catch {
          setInfo(undefined);
        }
      }
      setDialog((d) => (d?.kind === "setup" ? null : d));
    } finally {
      configuring.current = false;
      setSetupAction(null);
    }
  }, []);

  useEffect(() => {
    void api
      .profile()
      .then(setProfile)
      .catch((err) => notify((t) => t.notice(errorText(err)), true));
    void component("inspect");
    const stop = listen("setup-busy", () => notify((t) => t.busy, true));
    return () => {
      void stop.then((unlisten) => unlisten());
    };
  }, [component, notify]);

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
      const after = await api.change(data.revision, edit);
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
            : edit.kind === "edit"
              ? "changesSaved"
              : edit.enabled
                ? "keyEnabled"
                : "keyDisabled";
      notify((t) => t[result] + (after.legacy ? t.restartLegacy : ""));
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
      const preview = await api.chooseImport(data.revision, language);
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
    if (!data || !begin()) return;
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
        const checked = await api.check(data.revision, id);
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
    setupError,
    lastAction,
    component,
    page,
    setPage,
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
