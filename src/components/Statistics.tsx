import { useLocale } from "@/i18n";
import { useState } from "react";
import type { Manager } from "@/hooks/useManager";
import { nextLabel, totals } from "@/lib/pool";
import { sum } from "@/lib/utils";
import { Loading, VaultError } from "./Pool";
import { Icon, IconButton, Note, PageHeader, Tip } from "./ui/core";
import * as K from "./icons";

export function Statistics({ manager: m }: { manager: Manager }) {
  const t = useLocale();
  const [sort, setSort] = useState<number>();
  const [asc, setAsc] = useState(false);
  if (m.vaultError) return <VaultError manager={m} />;
  const data = m.data;
  if (!data) return <Loading text={t.readingHistory} />;
  const channels = data.channels;
  const sortIndex = sort ?? channels.length;
  if (!data.statsOnline) {
    return (
      <div className="secondary-page statistics">
        <PageHeader title={t.statistics}>
          <IconButton
            label={t.refreshLocal}
            icon={K.RotateCw}
            spin={m.refreshing}
            onClick={() => void m.refresh(true)}
          />
        </PageHeader>
        <Note tone="amber">{t.historyError}</Note>
      </div>
    );
  }

  const counts = totals(data);
  const priced = sum(data.keys.map((key) => key.activity.priced));
  const cost = sum(data.keys.map((key) => key.activity.knownCost));
  const max = Math.max(1, ...counts);
  const sorted = data.keys
    .map((key) => ({ key, values: [...key.calls, sum(key.calls)] }))
    .sort((a, b) => (asc ? 1 : -1) * (a.values[sortIndex] - b.values[sortIndex]));
  return (
    <div className="secondary-page statistics">
      <PageHeader title={t.statistics}>
        <IconButton
          label={t.refreshLocal}
          icon={K.RotateCw}
          spin={m.refreshing}
          onClick={() => void m.refresh(true)}
        />
      </PageHeader>
      <Tip text={m.provider === "exa" && priced ? t.costHelp(priced, sum(counts)) : t.countHelp}>
        <div className="usage-total" tabIndex={0}>
          <strong>{t.number(sum(counts))}</strong>
          <span>{t.totalCalls}</span>
          {m.provider === "exa" && priced > 0 && (
            <span className="stat-price">
              {t.knownCost}　{t.usd(cost)}
            </span>
          )}
        </div>
      </Tip>
      <table className="stat-table tool-usage" aria-label={t.rotation}>
        <thead>
          <tr>
            <th scope="col">{t.tool}</th>
            <th scope="col">{t.calls}</th>
            <th scope="col">{t.nextKey}</th>
          </tr>
        </thead>
        <tbody>
          {channels.map((channel, i) => {
            const next = nextLabel(data, i, t);
            return (
              <tr key={channel}>
                <td>{t[channel]}</td>
                <td>
                  <div className="tool-calls">
                    <div className="mini-meter" aria-hidden="true">
                      <i style={{ width: `${(100 * counts[i]) / max}%` }} />
                    </div>
                    <span style={{ minWidth: `max(47px, ${t.number(max).length}ch + 6px)` }}>
                      {t.number(counts[i])}
                    </span>
                  </div>
                </td>
                <td>
                  <Tip text={next}>
                    <span className="block truncate">{next}</span>
                  </Tip>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <h2 className="subheading" id="per-key-title">
        {t.perKey}
      </h2>
      {sorted.length ? (
        <table className="stat-table per-key" aria-labelledby="per-key-title">
          <thead>
            <tr>
              <th scope="col">{t.keyName}</th>
              {[...channels.map((channel) => t[channel]), t.total].map((c, i) => (
                <th
                  key={c}
                  scope="col"
                  aria-sort={sortIndex === i ? (asc ? "ascending" : "descending") : "none"}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setAsc(sortIndex === i ? !asc : false);
                      setSort(i);
                    }}
                  >
                    {c}
                    {sortIndex === i && (
                      <Icon
                        icon={K.ArrowDown}
                        size={12}
                        className={asc ? "rotate-180" : ""}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map(({ key, values }) => (
              <tr key={key.id}>
                <td>
                  <Tip text={t.keyLabel(key.name, key.suffix)}>
                    <button
                      type="button"
                      className="usage-key truncate"
                      aria-label={t.keyLabel(key.name, key.suffix)}
                      aria-haspopup="dialog"
                      disabled={m.working}
                      onClick={() => m.open({ kind: "usage", key })}
                    >
                      {key.name}
                    </button>
                  </Tip>
                </td>
                {values.map((value, i) => (
                  <td key={i}>{t.number(value)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Note>{t.noHistory}</Note>
      )}
    </div>
  );
}
