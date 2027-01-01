import { ProviderPicker } from "./ProviderPicker";
import { useLocale } from "@/i18n";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import type { Manager, Page } from "@/hooks/useManager";
import type { Preferences } from "@/hooks/usePreferences";
import { cn, duration } from "@/lib/utils";
import { providers, services } from "@/lib/api";
import { mcpState } from "@/lib/pool";
import { Icon, IconButton, Button, Tip } from "./ui/core";
import * as K from "./icons";
import { ProviderMark } from "./ProviderMark";

const icons = {
  pool: K.KeyRound,
  statistics: K.ChartBar,
  mcp: K.Server,
  skills: K.Puzzle,
  clients: K.Monitor,
  settings: K.Settings,
} as const;

export function TitleBar({ manager, prefs }: { manager: Manager; prefs: Preferences }) {
  const t = useLocale();
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    const win = getCurrentWindow();
    const sync = () => win.isMaximized().then(setMaximized);
    void sync();
    const stop = win.onResized(sync);
    return () => {
      void stop.then((unlisten) => unlisten());
    };
  }, []);
  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="brand" data-tauri-drag-region>
        <Icon
          icon={K.KeyRoundSync}
          className="app-mark"
          size={22}
          variant="soft"
          color="#496bfa"
          badgeColor="#233dbb"
          trigger="hover"
        />
        <strong data-tauri-drag-region>Research Switch</strong>
      </div>
      <IconButton
        label={prefs.rail ? t.expand : t.collapse}
        icon={prefs.rail ? K.PanelLeftOpen : K.PanelLeftClose}
        className="rail-control"
        onClick={() => prefs.update({ rail: !prefs.rail })}
      />
      {manager.profile?.isolated && <span className="sandbox-label">{t.isolated}</span>}
      <div className="h-full flex-1" data-tauri-drag-region />
      <IconButton icon={K.CircleHelp} label={t.help} onClick={() => manager.open({ kind: "help" })} />
      <div className="chrome-actions">
        <button aria-label={t.minimize} onClick={() => void getCurrentWindow().minimize()}>
          <Icon icon={K.Minus} trigger="none" size={15} />
        </button>
        <button
          aria-label={maximized ? t.restore : t.maximize}
          onClick={() => void getCurrentWindow().toggleMaximize()}
        >
          <Icon icon={maximized ? K.Copy : K.Square} trigger="none" size={14} />
        </button>
        <button aria-label={t.close} className="close-window" onClick={() => void getCurrentWindow().close()}>
          <Icon icon={K.X} trigger="none" size={16} />
        </button>
      </div>
    </header>
  );
}

export function Sidebar({ manager: m, prefs }: { manager: Manager; prefs: Preferences }) {
  const t = useLocale();
  const components = m.service.pages.filter((page) => page === "mcp" || page === "skills");
  const nav = (page: Page) => {
    const label = t[page],
      icon = icons[page];
    const state = m.info && page === "mcp" ? mcpState(m.info) : undefined;
    return (
      <Tip key={page} text={prefs.rail || prefs.compact ? label : ""} side="right">
        <button
          className="nav-item"
          data-kubai-trigger=""
          aria-current={page === m.page ? "page" : undefined}
          aria-label={label}
          disabled={m.navigationLocked}
          onClick={() => m.setPage(page)}
        >
          <Icon icon={icon} size={16} trigger="parent" />
          <span>{label}</span>
          {state && state.tone !== "muted" && (
            <i aria-label={t[state.label]} className={cn("ml-auto status-dot", state.tone)} />
          )}
          {page === "skills" && m.info?.owned && <small>{m.info.present.length}</small>}
        </button>
      </Tip>
    );
  };
  return (
    <nav aria-label={t.navigation} className="sidebar">
      <ProviderPicker
        items={providers.map((id) => ({ id, name: services[id].name, mark: <ProviderMark id={id} /> }))}
        value={m.provider}
        select={m.selectProvider}
        compact={prefs.rail || prefs.compact}
        disabled={m.navigationLocked || m.working}
      />
      <div className="nav-group">
        <h2>{t.workspace}</h2>
        {m.service.pages.filter((page) => page === "pool" || page === "statistics").map(nav)}
      </div>
      {components.length > 0 && (
        <div className="nav-group">
          <h2>{t.components}</h2>
          {components.map(nav)}
        </div>
      )}
      <div className="grow" />
      <Tip side="right" text={t.encryptedHint}>
        <div className="privacy">
          <Icon icon={K.ShieldCheck} size={16} trigger="none" />
          <span>{t.encrypted}</span>
        </div>
      </Tip>
      {nav("clients")}
      {nav("settings")}
    </nav>
  );
}

export function BatchStatus({ manager: m }: { manager: Manager }) {
  const t = useLocale();
  const p = m.progress;
  if (!p) return null;
  const name = m.data?.keys.find((k) => k.id === p.id)?.name ?? "";
  return (
    <div role="status" className="batch-status">
      <Icon icon={p.wait ? K.Clock : K.LoaderCircle} className={p.wait ? "" : "spin"} />
      <span className="truncate">
        {p.stopping ? t.stopping : p.wait ? t.waitUsage(duration(p.wait)) : t.checkingName(name)}
      </span>
      <div className="mini-meter">
        <i style={{ width: `${(100 * p.done) / p.total}%` }} />
      </div>
      <span>
        {p.done} / {p.total}
      </span>
      <Button size="sm" variant="outline" onClick={m.stopCheck} disabled={p.stopping}>
        {t.stop}
      </Button>
    </div>
  );
}
