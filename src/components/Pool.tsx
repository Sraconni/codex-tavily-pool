import { useLocale } from "@/i18n";
import { useEffect, useRef, useState, type RefObject } from "react";
import { DropdownMenu, Select } from "radix-ui";
import { AnimatePresence, m } from "motion/react";
import type { Manager } from "@/hooks/useManager";
import type { KeyRow, Snapshot } from "@/lib/api";
import { cn, now, sum } from "@/lib/utils";
import {
  cooldownReason,
  filterRows,
  filters,
  keyState,
  mcpState,
  nextLabel,
  quota,
  totals,
  type Filter,
} from "@/lib/pool";
import {
  Avatar,
  Button,
  Flag,
  Icon,
  IconButton,
  Note,
  PageHeader,
  Switch,
  Tip,
  type IconType,
} from "./ui/core";
import * as K from "./icons";
import { Detail, keyTone, Mask } from "./Detail";

export function Loading({ text }: { text: string }) {
  return (
    <div className="blank" role="status">
      <Icon icon={K.LoaderCircle} trigger="none" size={22} className="spin" />
      {text}
    </div>
  );
}

export function VaultError({ manager: m }: { manager: Manager }) {
  const t = useLocale();
  return (
    <section className="blank">
      <Avatar icon={K.ShieldAlert} tone="danger" />
      <h2>{t.vaultError}</h2>
      <p>{t.notice(m.vaultError)}</p>
      <Button onClick={() => void m.refresh(true)} variant="outline">
        <Icon icon={K.RotateCw} />
        {t.reload}
      </Button>
    </section>
  );
}

function Welcome({ manager: m }: { manager: Manager }) {
  const t = useLocale();
  const info = m.info;
  const hasSkills = info?.owned && info.manual === 6 && !info.market && !info.cleanup;
  const local = info && mcpState(info).tone === "green";
  const step = (
    label: string,
    body: string,
    icon: IconType,
    done: boolean | undefined,
    page: "skills" | "mcp",
  ) => (
    <button type="button" className="start-step" onClick={() => m.setPage(page)} data-kubai-trigger="">
      <Avatar icon={done ? K.CircleCheck : icon} tone={done ? "green" : "blue"} />
      <span className="flex-1 text-left">
        <strong>{label}</strong>
        <small>{body}</small>
      </span>
      <span className={done ? "green" : "muted"}>{done ? t.done : t.view}</span>
      <Icon icon={K.ChevronRight} size={15} />
    </button>
  );
  return (
    <section className="pool-pane no-keys">
      <div className="pool-inner">
        <PageHeader title={t.pool} count={0}>
          <IconButton
            icon={K.RotateCw}
            spin={m.refreshing}
            label={t.refreshLocal}
            onClick={() => void m.refresh(true)}
          />
        </PageHeader>
        <div className="welcome-scroll">
          <div className="welcome">
            <div className="key-emblem">
              <Icon icon={K.KeyRound} trigger="hover" size={31} />
            </div>
            <h2>{t.firstKey}</h2>
            <p>{t.firstKeyHelp}</p>
            <div className="flex justify-center gap-2.5">
              <Button disabled={m.working} onClick={() => m.open({ kind: "add" })}>
                <Icon icon={K.Plus} />
                {t.addKey}
              </Button>
              <Button variant="outline" disabled={m.working} onClick={() => void m.chooseImport()}>
                <Icon icon={K.FileUp} />
                {t.importTxt}
              </Button>
            </div>
            <div className="start-steps">
              {step(t.officialSkills, hasSkills ? t.installedSix : t.getSix, K.Puzzle, hasSkills, "skills")}
              {step(t.localMcp, local ? t.onDemand : t.enableRotation, K.Server, local, "mcp")}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function Summary({ data }: { data: Snapshot }) {
  const t = useLocale();
  const count = data.keys.filter((k) => k.enabled).length;
  const next = nextLabel(data, 0, t);
  return (
    <div className="summary">
      <div>
        <span>
          <Icon icon={K.KeyRound} size={16} />
          {t.enabled}
        </span>
        <strong>
          {count}
          <small> / {data.keys.length}</small>
        </strong>
      </div>
      <div>
        <span>
          <Icon icon={K.ChartLine} size={16} />
          {t.totalCalls}
        </span>
        <strong>{data.statsOnline ? t.number(sum(totals(data.keys))) : "—"}</strong>
      </div>
      <div>
        <span>
          <Icon icon={K.Repeat} size={16} />
          {t.nextSearch}
        </span>
        <Tip text={next}>
          <strong className="next-text truncate">{next}</strong>
        </Tip>
      </div>
    </div>
  );
}

function Tools({ manager: m, data }: { manager: Manager; data: Snapshot }) {
  const t = useLocale();
  const full = data.keys.length >= 64;
  return (
    <>
      <Tip text={t.importHint}>
        <Button
          variant="outline"
          disabled={m.working || full}
          aria-label={t.importTxt}
          onClick={() => void m.chooseImport()}
        >
          <Icon icon={K.FileUp} />
          <span>{t.importTxt}</span>
        </Button>
      </Tip>
      <Tip text={t.checkAllHint}>
        <Button variant="outline" aria-label={t.checkAll} disabled={m.working} onClick={() => void m.check()}>
          <Icon icon={K.Activity} />
          <span>{t.checkAll}</span>
        </Button>
      </Tip>
      <Tip text={full ? t.full : t.addHint}>
        <Button aria-label={t.addKey} disabled={m.working || full} onClick={() => m.open({ kind: "add" })}>
          <Icon icon={K.Plus} size={18} />
          <span>{t.addKey}</span>
        </Button>
      </Tip>
    </>
  );
}

function Filters({
  query,
  setQuery,
  filter,
  setFilter,
  searchRef,
  manager: m,
  data,
}: {
  query: string;
  setQuery: (v: string) => void;
  filter: Filter;
  setFilter: (f: Filter) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  manager: Manager;
  data: Snapshot;
}) {
  const t = useLocale();
  const last = Math.max(0, ...data.keys.map((k) => k.meter?.Time ?? 0));
  function changeQuery(value: string) {
    if (/tvly-/i.test(value)) {
      setQuery("");
      m.notify((copy) => copy.pasteHint, true);
      return;
    }
    setQuery(value);
  }
  return (
    <div className="toolbar">
      <label className="search-field">
        <Icon icon={K.Search} size={16} trigger="none" />
        <input
          ref={searchRef}
          type="text"
          aria-label={t.searchHint}
          placeholder={t.searchHint}
          value={query}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => changeQuery(e.target.value)}
          onPaste={(e) => {
            if (/tvly-/i.test(e.clipboardData.getData("text"))) {
              e.preventDefault();
              changeQuery("tvly-");
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query) {
              e.stopPropagation();
              setQuery("");
            }
          }}
        />
        {query ? (
          <button
            aria-label={t.clearSearch}
            type="button"
            onClick={() => {
              setQuery("");
              searchRef.current?.focus();
            }}
          >
            <Icon icon={K.X} size={15} />
          </button>
        ) : (
          <kbd>Ctrl F</kbd>
        )}
      </label>
      <Select.Root value={filter} onValueChange={(v) => setFilter(v as Filter)}>
        <Select.Trigger aria-label={t.filterStatus} className="select-trigger">
          <Select.Value />
          <Select.Icon asChild>
            <Icon icon={K.ChevronDown} size={15} />
          </Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Content className="menu" position="popper" sideOffset={5}>
            <Select.Viewport>
              {filters.map((f) => (
                <Select.Item key={f} value={f} className="menu-item">
                  <Select.ItemText>{t[f]}</Select.ItemText>
                  <Select.ItemIndicator className="ml-auto">
                    <Icon icon={K.Check} size={15} />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
      <div className="last-check">{last > 0 ? t.checkedAt(t.timestamp(last, true)) : t.neverChecked}</div>
      <IconButton
        icon={K.RotateCw}
        label={t.refreshLocal}
        spin={m.refreshing}
        disabled={m.working}
        className="refresh"
        onClick={() => void m.refresh(true)}
      />
    </div>
  );
}

function QuotaCell({ row }: { row: KeyRow }) {
  const t = useLocale();
  const { visible, exhausted, shared, extra } = quota(row.meter);
  if (!visible) return <span className="muted">{row.meter?.Status === "有效" ? t.unlimited : "—"}</span>;
  return (
    <Tip text={shared ? (visible === extra ? t.extraBalance : t.sharedBalance) : t.keyBalance}>
      <div
        className={cn(
          "quota-cell",
          !row.enabled ? "muted" : exhausted || visible.percent < 15 ? "amber" : "",
        )}
      >
        <span>
          <strong>{t.number(visible.left)}</strong> <small>/ {t.number(visible.cap)}</small>
        </span>
        <div className="mini-meter">
          <i style={{ width: visible.percent + "%" }} />
        </div>
      </div>
    </Tip>
  );
}

function RowActions({ row, manager: m, onShow }: { row: KeyRow; manager: Manager; onShow: () => void }) {
  const t = useLocale();
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={t.moreFor(row.name)}>
          <Icon icon={K.MoreHorizontal} />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu" align="end" sideOffset={3} collisionPadding={8}>
          <DropdownMenu.Item className="menu-item" onSelect={onShow}>
            <Icon icon={K.PanelRight} />
            {t.details}
          </DropdownMenu.Item>
          <DropdownMenu.Item className="menu-item" disabled={m.working} onSelect={() => void m.check(row)}>
            <Icon icon={K.Activity} />
            {t.checkKey}
          </DropdownMenu.Item>
          <DropdownMenu.Item
            className="menu-item"
            disabled={m.working}
            onSelect={() => m.open({ kind: "edit", key: row })}
          >
            <Icon icon={K.Pencil} />
            {t.editKey}
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="menu-rule" />
          <DropdownMenu.Item
            className="menu-item danger"
            disabled={m.working}
            onSelect={() => m.open({ kind: "delete", key: row })}
          >
            <Icon icon={K.Trash} />
            {t.deleteKey}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function KeyTable({
  manager: m,
  data,
  rows,
  selected,
  select,
}: {
  manager: Manager;
  data: Snapshot;
  rows: KeyRow[];
  selected?: string;
  select: (id: string) => void;
}) {
  const t = useLocale();
  return (
    <table className="key-table" aria-label={t.pool}>
      <thead>
        <tr>
          <th>{t.keyName}</th>
          <th>{t.remaining}</th>
          <th>{t.calls}</th>
          <th>{t.status}</th>
          <th>{t.enable}</th>
          <th>
            <span className="sr-only">{t.actions}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const next = data.statsOnline && data.globalUntil <= now() && data.next[0] === row.id;
          const checking = m.progress?.id === row.id && !m.progress.wait;
          const status = checking ? ({ label: "checking", tone: "blue" } as const) : keyState(row);
          return (
            <tr
              key={row.id}
              data-id={row.id}
              data-selected={row.id === selected}
              data-on={row.enabled}
              onClick={(e) => {
                if (!(e.target as Element).closest("button,[role=menu],[role=switch]")) select(row.id);
              }}
            >
              <td>
                <button
                  type="button"
                  className="key-button"
                  data-kubai-trigger=""
                  aria-pressed={selected === row.id}
                  aria-label={t.keyLabel(row.name, row.suffix)}
                  onClick={() => select(row.id)}
                >
                  <Avatar icon={K.KeyRound} tone={row.enabled ? keyTone(row.id) : "muted"} />
                  <span className="min-w-0">
                    <span className="key-label">
                      <Tip text={row.name}>
                        <strong className="truncate">{row.name}</strong>
                      </Tip>
                      {next && <small className="next-chip">{t.next}</small>}
                    </span>
                    <Mask row={row} />
                  </span>
                </button>
              </td>
              <td>
                <QuotaCell row={row} />
              </td>
              <td>{data.statsOnline ? t.number(sum(row.calls)) : "—"}</td>
              <td>
                <Flag {...status} />
              </td>
              <td>
                <Switch
                  checked={row.enabled}
                  aria-label={t.enableName(row.name)}
                  disabled={m.working}
                  onCheckedChange={() => m.toggle(row)}
                />
              </td>
              <td>
                <RowActions row={row} manager={m} onShow={() => select(row.id)} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Warning({ data, manager }: { data: Snapshot; manager: Manager }) {
  const t = useLocale();
  if (data.cacheWarning) return <Note tone="amber">{t.cacheWarning}</Note>;
  if (!data.statsOnline) return <Note tone="amber">{t.statsWarning}</Note>;
  if (data.globalUntil > now())
    return (
      <Note tone="amber">
        {t.serverPause(t[cooldownReason(data.globalReason)], t.timestamp(data.globalUntil, true))}
      </Note>
    );
  if (!data.keys.some((k) => k.enabled)) return <Note tone="amber">{t.allDisabled}</Note>;
  if (manager.info && mcpState(manager.info).tone === "danger")
    return (
      <Note tone="amber">
        {t.mcpConflict}
        <button className="text-link" onClick={() => manager.setPage("mcp")}>
          {t.inspectConfig}
        </button>
      </Note>
    );
  if (manager.info?.migrate)
    return (
      <Note tone="amber">
        {t.oldServer}
        <button className="text-link" onClick={() => manager.setPage("mcp")}>
          {t.migrateServer}
        </button>
      </Note>
    );
  if (manager.info && !manager.info.active)
    return (
      <Note>
        {t.inactiveServer}
        <button className="text-link" onClick={() => manager.setPage("mcp")}>
          {t.setUp}
        </button>
      </Note>
    );
  return null;
}

export function Pool({ manager: mng }: { manager: Manager }) {
  const t = useLocale();
  const { data, dialog, reveal, clearReveal } = mng;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<string>();
  const searchRef = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const rows = filterRows(data?.keys ?? [], query, filter);
  const current = rows.find((k) => k.id === selected);
  useEffect(() => {
    if (dialog) return;
    const handle = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        const focusSearch = () => {
          searchRef.current?.focus();
          searchRef.current?.select();
        };
        if (searchRef.current && getComputedStyle(searchRef.current).visibility === "hidden") {
          setSelected(undefined);
          requestAnimationFrame(focusSearch);
        } else focusSearch();
      }
      if (event.key === "Escape" && !event.defaultPrevented) setSelected(undefined);
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [dialog]);
  useEffect(() => {
    if (!reveal) return;
    setQuery("");
    setFilter("all");
    if (selected) setSelected(reveal.id);
    requestAnimationFrame(() =>
      list.current?.querySelector(`[data-id="${reveal.id}"]`)?.scrollIntoView({ block: "nearest" }),
    );
    clearReveal();
  }, [reveal, selected, clearReveal]);
  useEffect(() => {
    if (selected && !current && !reveal) setSelected(undefined);
  }, [selected, current, reveal]);
  if (mng.vaultError) return <VaultError manager={mng} />;
  if (!data) return <Loading text={t.openingVault} />;
  if (!data.keys.length) return <Welcome manager={mng} />;
  const clear = () => {
    setFilter("all");
    setQuery("");
  };
  return (
    <div className={cn("pool-layout", current && "has-detail")}>
      <section className="pool-pane">
        <div className="pool-inner">
          <PageHeader
            title={t.pool}
            count={rows.length === data.keys.length ? rows.length : `${rows.length} / ${data.keys.length}`}
          >
            <Tools manager={mng} data={data} />
          </PageHeader>
          <Summary data={data} />
          <Warning data={data} manager={mng} />
          <Filters
            {...{ query, filter, searchRef, data }}
            manager={mng}
            setQuery={(v) => {
              setQuery(v);
              list.current?.scrollTo(0, 0);
            }}
            setFilter={(f) => {
              setFilter(f);
              list.current?.scrollTo(0, 0);
            }}
          />
          <div className="list-scroll" ref={list}>
            {rows.length ? (
              <KeyTable
                manager={mng}
                data={data}
                rows={rows}
                selected={selected}
                select={(id) => setSelected(id)}
              />
            ) : (
              <div className="blank">
                <Icon icon={K.Search} size={24} trigger="none" />
                <h2>{t.noMatches}</h2>
                <Button variant="outline" size="sm" onClick={clear}>
                  {t.clearFilters}
                </Button>
              </div>
            )}
          </div>
        </div>
      </section>
      <AnimatePresence initial={false}>
        {current && (
          <m.aside
            aria-label={t.keyDetail}
            className="detail-pane"
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 20 }}
          >
            <Detail
              key={current.id}
              row={current}
              manager={mng}
              data={data}
              close={() => setSelected(undefined)}
            />
          </m.aside>
        )}
      </AnimatePresence>
    </div>
  );
}
