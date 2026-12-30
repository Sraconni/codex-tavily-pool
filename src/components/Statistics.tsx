import { useLocale } from "@/i18n";
import { useState } from "react";
import type { Manager } from "@/hooks/useManager";
import { channels, nextLabel, totals } from "@/lib/pool";
import { cn, now, sum } from "@/lib/utils";
import { Distribution, Mask } from "./Detail";
import { Loading, Summary, VaultError } from "./Pool";
import { Icon, IconButton, Note, PageHeader, Tip } from "./ui/core";
import * as K from "./icons";

export function Statistics({ manager: m }: { manager: Manager }) {
  const t = useLocale();
  const [sort, setSort] = useState(5);
  const [asc, setAsc] = useState(false);
  if (m.vaultError) return <VaultError manager={m} />;
  const data = m.data;
  if (!data) return <Loading text={t.readingHistory} />;
  const counts = totals(data.keys);
  const sorted = data.keys
    .map((k) => ({ ...k, values: [...k.calls, sum(k.calls)] }))
    .sort((a, b) => (asc ? 1 : -1) * (a.values[sort] - b.values[sort]));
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
      <Summary data={data} />
      {data.statsOnline ? (
        <>
          <div className="stat-grid">
            <Distribution calls={counts} />
            <section>
              <div className="section-line">
                <h3>{t.rotation}</h3>
                <span className="muted text-xs">{t.nextKey}</span>
              </div>
              {channels.map((title, i) => {
                const name = nextLabel(data, i, t);
                return (
                  <div key={title} className="stat-next">
                    <span>{t[title]}</span>
                    <Icon icon={K.ArrowRight} size={14} trigger="none" />
                    <Tip text={name}>
                      <strong className={cn("truncate", data.next[i] && data.globalUntil <= now() && "blue")}>
                        {name}
                      </strong>
                    </Tip>
                  </div>
                );
              })}
            </section>
          </div>
          <h2 className="subheading">{t.perKey}</h2>
          {sorted.length ? (
            <table className="stat-table">
              <thead>
                <tr>
                  <th>{t.keyName}</th>
                  {[...channels.map((channel) => t[channel]), t.total].map((c, i) => (
                    <th key={c} aria-sort={sort === i ? (asc ? "ascending" : "descending") : "none"}>
                      <button
                        type="button"
                        onClick={() => {
                          setAsc(sort === i ? !asc : false);
                          setSort(i);
                        }}
                      >
                        {c}
                        {sort === i && (
                          <Icon icon={K.ChevronDown} size={13} className={asc ? "rotate-180" : ""} />
                        )}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sorted.map((k) => (
                  <tr key={k.id}>
                    <td>
                      <Tip text={k.name}>
                        <strong className="block truncate">{k.name}</strong>
                      </Tip>
                      <Mask row={k} />
                    </td>
                    {k.values.map((v, i) => (
                      <td className={cn(sort === i && "blue", !v && "muted")} key={i}>
                        {t.number(v)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Note>{t.noHistory}</Note>
          )}
          <p className="footnote">{t.countHelp}</p>
        </>
      ) : (
        <Note tone="amber">{t.historyError}</Note>
      )}
    </div>
  );
}
