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
  rotation,
  quota,
  skillState,
  recentState,
  looksLikeKey,
  type Filter,
} from "@/lib/pool";
import {
  ActionMenu,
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
import { Detail, Mask } from "./Detail";
import { ToolChoice } from "./Rotation";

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
  const local = info && mcpState(info).tone === "green";
  const hasSkills = info && local && skillState(info).tone === "green" && !info.disabledSkills.length;
  const step = (
    label: string,
    body: string,
    icon: IconType,
    done: boolean | undefined,
    page: "skills" | "mcp",
  ) => (
    <button type="button" className="start-step" onClick={() => m.setPage(page)} data-kubai-trigger="">
      <Avatar icon={done ? K.CircleCheck : icon} tone={done ? "green" : "muted"} />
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
        <PageHeader title={t.pool}>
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
            <h2>{t.firstKey(m.service.name)}</h2>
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
              {step(t.localMcp, local ? t.onDemand : t.enableRotation, K.Server, local, "mcp")}
              {step(t.skills, hasSkills ? t.installed : t.getGuides, K.Puzzle, hasSkills, "skills")}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Summary({ data, manager }: { data: Snapshot; manager: Manager }) {
  const index = manager.toolIndex;
  const queue = rotation(data, index);
  const order =
    queue
      .slice(0, 6)
      .map((key) => key.name)
      .join(" → ") + (queue.length > 6 ? " → …" : "");
  const t = useLocale();
  const count = data.keys.filter((k) => k.enabled).length;
  const next = nextLabel(data, index, t);
  return (
    <div className="summary" aria-live="polite">
      <div>
        <strong>
          {count} / {data.keys.length}
        </strong>
        <span>{t.enabledCount}</span>
      </div>
      <div>
        <ToolChoice manager={manager} data={data} />
        <Tip text={order ? t.queueFor(t[data.channels[index]]) + " · " + order : next}>
          <strong className="next-text truncate" tabIndex={0}>
            {next}
          </strong>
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
      {m.service.usage && (
        <Tip text={t.checkAllHint}>
          <Button
            variant="outline"
            aria-label={t.checkAll}
            disabled={m.working}
            onClick={() => void m.check()}
          >
            <Icon icon={K.Activity} />
            <span>{t.checkAll}</span>
          </Button>
        </Tip>
      )}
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
    if (looksLikeKey(value)) {
      setQuery("");
      m.notify((copy) => copy.pasteHint, true);
      return;
    }
    setQuery(value);
  }
  return (
    <div className="toolbar search-toolbar">
      <label className="search-field">
        <input
          ref={searchRef}
          type="text"
          aria-label={t.searchHint}
          aria-keyshortcuts="Control+f"
          placeholder={t.searchHint}
          value={query}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => changeQuery(e.target.value)}
          onPaste={(e) => {
            if (looksLikeKey(e.clipboardData.getData("text"))) {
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
        {query && (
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
              {filters
                .filter((f) => m.service.usage || (f !== "unchecked" && f !== "verified"))
                .map((f) => (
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
      <div className="grow" />
      {m.service.usage && (
        <div className="last-check">{last > 0 ? t.checkedAt(t.timestamp(last, true)) : t.neverChecked}</div>
      )}
      <IconButton
        icon={K.RotateCw}
        label={t.refreshLocal}
        spin={m.refreshing}
        disabled={m.working}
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

function RecentCell({ row }: { row: KeyRow }) {
  const t = useLocale();
  const { lastUsed, lastStatus } = row.activity;
  if (!lastUsed) return <span className="muted">{t.noCalls}</span>;
  return (
    <div className="latest-call">
      <span>{t.timestamp(lastUsed, true)}</span>
      <small>{lastStatus === "ok" ? t.success : t[recentState(lastStatus)]}</small>
    </div>
  );
}

function RowActions({ row, manager: m, onShow }: { row: KeyRow; manager: Manager; onShow: () => void }) {
  const t = useLocale();
  const data = m.data!;
  const index = data.keys.indexOf(row);
  const tool = data.channels[m.toolIndex];
  const canMove = !m.working && data.statsOnline;
  const canSet =
    canMove &&
    row.enabled &&
    row.until <= now() &&
    data.globalUntil <= now() &&
    data.next[m.toolIndex] !== row.id;
  return (
    <ActionMenu label={t.moreFor(row.name)}>
      <DropdownMenu.Item className="menu-item" onSelect={onShow}>
        <Icon icon={K.PanelRight} />
        {t.details}
      </DropdownMenu.Item>
      {m.service.usage && (
        <DropdownMenu.Item className="menu-item" disabled={m.working} onSelect={() => void m.check(row)}>
          <Icon icon={K.Activity} />
          {t.checkKey}
        </DropdownMenu.Item>
      )}
      <DropdownMenu.Item
        className="menu-item"
        disabled={!canSet}
        onSelect={() => void m.change({ kind: "setNext", id: row.id, channel: tool })}
      >
        <Icon icon={K.Repeat} />
        {t.useNext(t[tool])}
      </DropdownMenu.Item>
      <DropdownMenu.Item
        className="menu-item"
        disabled={!canMove || index === 0}
        onSelect={() => void m.change({ kind: "move", id: row.id, position: index - 1 })}
      >
        <Icon icon={K.ArrowDown} className="rotate-180" />
        {t.moveUp}
      </DropdownMenu.Item>
      <DropdownMenu.Item
        className="menu-item"
        disabled={!canMove || index === data.keys.length - 1}
        onSelect={() => void m.change({ kind: "move", id: row.id, position: index + 1 })}
      >
        <Icon icon={K.ArrowDown} />
        {t.moveDown}
      </DropdownMenu.Item>
      <DropdownMenu.Separator className="menu-rule" />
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
    </ActionMenu>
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
          <th>{m.service.usage ? t.remaining : t.lastCall}</th>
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
          const next = data.statsOnline && data.globalUntil <= now() && data.next[m.toolIndex] === row.id;
          const checking = m.progress?.id === row.id && !m.progress.wait;
          const status = checking
            ? ({ label: "checking", tone: "blue" } as const)
            : keyState(row, now(), m.service.usage);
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
                  aria-description={next ? t.nextNote(t[data.channels[m.toolIndex]]) : undefined}
                  onClick={() => select(row.id)}
                >
                  <Avatar icon={K.KeyRound} tone={next ? "blue" : "muted"} />
                  <span className="min-w-0">
                    <span className={cn("key-label", next && "blue")}>
                      <Tip text={row.name}>
                        <strong className="truncate">{row.name}</strong>
                      </Tip>
                    </span>
                    <Mask row={row} />
                  </span>
                </button>
              </td>
              <td>{m.service.usage ? <QuotaCell row={row} /> : <RecentCell row={row} />}</td>
              <td>
                {data.statsOnline ? (
                  <Tip text={t.callsTotal(t.number(sum(row.calls)))}>
                    <span>{t.number(row.calls[m.toolIndex])}</span>
                  </Tip>
                ) : (
                  "—"
                )}
              </td>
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
        if (list.current && getComputedStyle(list.current).visibility === "hidden") setSelected(undefined);
        requestAnimationFrame(focusSearch);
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
          <PageHeader title={t.pool}>
            <Tools manager={mng} data={data} />
          </PageHeader>
          <Summary data={data} manager={mng} />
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
