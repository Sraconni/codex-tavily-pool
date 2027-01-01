import { useLocale } from "@/i18n";
import { m } from "motion/react";
import type { KeyRow, Snapshot, Tool } from "@/lib/api";
import type { Manager } from "@/hooks/useManager";
import { recentState, cooldownReason, keyState, quota, meterStatus } from "@/lib/pool";
import { cn, now, sum } from "@/lib/utils";
import { Avatar, Button, Flag, Icon, IconButton, Note, Switch, Tip } from "./ui/core";
import * as K from "./icons";

export function Mask({ row }: { row: KeyRow }) {
  return <span className="mask">••••　{row.suffix}</span>;
}

export function Distribution({ calls, channels }: { calls: number[]; channels: Tool[] }) {
  const t = useLocale();
  const max = Math.max(...calls, 1);
  return (
    <section className="distribution">
      <div className="section-line">
        <h3>{t.distribution}</h3>
        <span className="muted text-xs">{t.callsTotal(t.number(sum(calls)))}</span>
      </div>
      {channels.map((title, i) => (
        <div key={title} className="channel-bar">
          <span>{t[title]}</span>
          <div className="mini-meter">
            <m.i initial={false} animate={{ width: `${(100 * calls[i]) / max}%` }} />
          </div>
          <strong>{t.number(calls[i])}</strong>
        </div>
      ))}
    </section>
  );
}

function Usage({ row }: { row: KeyRow }) {
  const t = useLocale();
  const meter = row.meter;
  const { visible, shared, exhausted, extra } = quota(meter);
  const fields = meter
    ? ([
        [t.individual, meter.Used, meter.Cap],
        [t.shared, meter.PlanUsed, meter.PlanCap],
        [t.payGo, meter.ExtraUsed, meter.ExtraCap],
      ] as const)
    : [];
  const label = !visible
    ? t.remaining
    : !shared
      ? t.keyRemaining
      : visible === extra
        ? t.extraBalance
        : t.planRemaining;
  return (
    <section className="usage-panel">
      <div className="usage-heading">
        <div className={cn("quota-ring", exhausted && "amber")}>
          <svg viewBox="0 0 84 84" aria-hidden="true">
            <circle cx="42" cy="42" r="37" stroke="var(--track)" />
            {visible && visible.percent > 0 && (
              <m.circle
                cx="42"
                cy="42"
                r="37"
                pathLength={100}
                stroke="currentColor"
                strokeLinecap="round"
                initial={false}
                animate={{ strokeDasharray: `${visible.percent} 100` }}
              />
            )}
          </svg>
          <strong>
            {visible ? visible.percent + "%" : <Icon icon={K.Activity} size={22} trigger="none" />}
          </strong>
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs">
            <span className="shrink-0">{label}</span>
            {meter?.Plan && <span className="plan-name truncate">{meter.Plan}</span>}
          </div>
          {visible ? (
            <div className="detail-amount">
              {t.number(visible.left)} <small>/ {t.number(visible.cap)}</small>
            </div>
          ) : (
            <h3>
              {meter ? (meter.Status === "有效" ? t.unlimited : t[meterStatus(meter.Status)]) : t.notChecked}
            </h3>
          )}
          <div className="muted text-xs">
            {meter ? t.checkedAt(t.timestamp(meter.Time)) : t.checkForUsage}
          </div>
        </div>
      </div>
      {meter?.Status === "有效" && (
        <div className="usage-breakdown">
          <div className="section-line mb-2">
            <span>{t.source}</span>
            <span>{t.usedLimit}</span>
          </div>
          {fields.map(
            ([item, used, cap]) =>
              (used != null || cap != null) && (
                <div className="section-line" key={item}>
                  <span>{item}</span>
                  <strong>
                    {used == null ? "—" : t.number(used)} / {cap == null ? t.unlimited : t.number(cap)}
                  </strong>
                </div>
              ),
          )}
        </div>
      )}
    </section>
  );
}

export function ExaUsage({ row }: { row: KeyRow }) {
  const t = useLocale();
  const { lastUsed, lastStatus, priced, knownCost } = row.activity;
  return (
    <section className="usage-panel exa-usage">
      <div className="section-line">
        <span>{t.teamName}</span>
        <strong>{row.team || t.defaultTeam}</strong>
      </div>
      <div className="section-line">
        <span>{t.lastCall}</span>
        <strong>{lastUsed ? t.timestamp(lastUsed) : t.noCalls}</strong>
      </div>
      {lastStatus && (
        <div className="section-line">
          <span>{t.result}</span>
          <strong>{lastStatus === "ok" ? t.success : t[recentState(lastStatus)]}</strong>
        </div>
      )}
      <Tip text={t.costHelp(priced, sum(row.calls))}>
        <div className="section-line" tabIndex={0}>
          <span>{t.knownCost}</span>
          <strong>{priced ? t.usd(knownCost) : "—"}</strong>
        </div>
      </Tip>
    </section>
  );
}

export function Detail({
  row,
  manager: mgr,
  data,
  close,
}: {
  row: KeyRow;
  manager: Manager;
  data: Snapshot;
  close: () => void;
}) {
  const t = useLocale();
  const checking = mgr.progress?.id === row.id;
  const paused = row.until > now();
  const next = data.globalUntil <= now() && data.next[mgr.toolIndex] === row.id;
  return (
    <>
      <div className="detail-header">
        <span>{t.keyDetail}</span>
        <IconButton label={t.closeDetail} icon={K.X} onClick={close} />
      </div>
      <div className="detail-scroll">
        <div className="detail-name">
          <Avatar icon={K.KeyRound} tone={data.statsOnline && next ? "blue" : "muted"} />
          <div className="min-w-0 grow">
            <Tip text={row.name}>
              <h2 className="truncate">{row.name}</h2>
            </Tip>
            <Mask row={row} />
          </div>
          <Flag {...keyState(row, now(), mgr.service.usage)} />
          <Switch
            checked={row.enabled}
            aria-label={t.rotate}
            disabled={mgr.working}
            onCheckedChange={() => mgr.toggle(row)}
          />
        </div>
        {mgr.service.usage ? <Usage row={row} /> : <ExaUsage row={row} />}
        {!row.enabled ? (
          <Note>{t.disabledNote}</Note>
        ) : paused ? (
          <Note tone="amber">{t.keyPause(t[cooldownReason(row.reason)], t.timestamp(row.until, true))}</Note>
        ) : (
          next && (
            <Note tone="blue" icon={K.Repeat}>
              {t.nextNote(t[data.channels[mgr.toolIndex]])}
            </Note>
          )
        )}
        {data.statsOnline ? (
          <Distribution calls={row.calls} channels={data.channels} />
        ) : (
          <Note tone="amber">{t.noStats}</Note>
        )}
      </div>
      <div className="detail-actions">
        {mgr.service.usage && (
          <Button disabled={mgr.working} onClick={() => void mgr.check(row)}>
            <Icon icon={checking ? K.LoaderCircle : K.Activity} className={checking ? "spin" : ""} />
            {checking ? t.checking : t.checkKey}
          </Button>
        )}
        <Button variant="outline" disabled={mgr.working} onClick={() => mgr.open({ kind: "edit", key: row })}>
          <Icon icon={K.Pencil} />
          {t.edit}
        </Button>
        <Button
          variant="remove"
          className="ml-auto"
          disabled={mgr.working}
          onClick={() => mgr.open({ kind: "delete", key: row })}
        >
          <Icon icon={K.Trash} />
          {t.remove}
        </Button>
      </div>
    </>
  );
}
