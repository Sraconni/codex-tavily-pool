import { Tabs } from "radix-ui";
import { useLocale } from "@/i18n";
import type { Manager } from "@/hooks/useManager";
import { providers, services, type ComponentInfo } from "@/lib/api";
import { mcpState } from "@/lib/pool";
import { Button, Flag, Icon, Note, PageHeader, Tip } from "./ui/core";
import { ProviderMark } from "./ProviderMark";
import { Loading } from "./Pool";
import { confirmSetup, Feedback, Refresh } from "./Setup";
import * as K from "./icons";

type Props = { manager: Manager };

export function Clients({ manager: m }: Props) {
  const t = useLocale();
  return (
    <Tabs.Root className="secondary-page clients" defaultValue="codex">
      <PageHeader title={t.clients}>
        <Tabs.List className="segmented" aria-label={t.clients}>
          <Tabs.Trigger value="codex">Codex</Tabs.Trigger>
          <Tabs.Trigger value="claude">Claude Code</Tabs.Trigger>
        </Tabs.List>
      </PageHeader>
      <Tabs.Content value="codex">
        <Feedback manager={m} all />
        <CodexProfile manager={m} />
      </Tabs.Content>
      <Tabs.Content value="claude">
        <div className="client-heading">
          <h2>{t.providers}</h2>
          <Flag label="inDevelopment" tone="muted" />
        </div>
        <div className="inventory-list">
          {providers.map((id) => (
            <section className="provider-connection" key={id} aria-label={services[id].name}>
              <ProviderMark id={id} />
              <h2 className="grow">{services[id].name}</h2>
              <Button size="sm" variant="outline" disabled>
                <Icon icon={K.Activity} size={15} trigger="none" />
                {t.debug}
              </Button>
            </section>
          ))}
        </div>
      </Tabs.Content>
    </Tabs.Root>
  );
}

function Preference({ manager: m, info }: Props & { info: ComponentInfo }) {
  const t = useLocale();
  const selected = info.preference;
  const owner = selected === "tavily" || selected === "exa" ? m.connections[selected] : undefined;
  const owned = owner?.prefOwned ? owner : undefined;
  const ask = (target: ComponentInfo, on: boolean) => {
    const path = target.codex + "\\AGENTS.md";
    confirmSetup(
      m,
      target,
      on ? "preference-on" : "preference-off",
      on ? t.enableRule : t.removeRule,
      (on ? t.addRuleHelp(services[target.provider].name) : t.removeRuleHelp) + "\n\n" + path,
      on ? t.saveRule : t.clearRule,
    );
  };
  return (
    <section className="component-card preference-card" aria-label={t.preferredSearch}>
      <div className="setting-row">
        <h2>
          <Icon icon={K.Search} size={16} trigger="none" />
          {t.preferredSearch}
        </h2>
        {info.ruleConflict ? (
          owned && (
            <Button size="sm" variant="outline" disabled={!!m.setupAction} onClick={() => ask(owned, false)}>
              {t.clearRule}
            </Button>
          )
        ) : (
          <div className="segmented" role="group" aria-label={t.preferredSearch}>
            <button
              type="button"
              aria-pressed={selected === "auto"}
              aria-label={owned ? t.clearRule : t.codexDefault}
              disabled={!!m.setupAction || (!owned && selected !== "auto")}
              onClick={() => owned && ask(owned, false)}
            >
              {t.codexDefault}
            </button>
            {providers.map((id) => {
              const target = m.connections[id];
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={selected === id}
                  aria-label={t.prefer(services[id].name)}
                  disabled={!!m.setupAction || !target?.current || !!target.conflicts.length}
                  onClick={() => target && selected !== id && ask(target, true)}
                >
                  {services[id].name}
                </button>
              );
            })}
          </div>
        )}
      </div>
      {info.ruleConflict && <Note tone="amber">{info.ruleOverride ? t.overrideRule : t.manualRule}</Note>}
    </section>
  );
}

function CodexProfile({ manager: m }: Props) {
  const t = useLocale();
  const info = m.connections.tavily ?? m.connections.exa;
  return (
    <>
      <div className="client-heading">
        <h2>{t.providers}</h2>
        <Tip text={t.userScope}>
          <span className="muted" tabIndex={0}>
            <Icon icon={K.CircleHelp} size={14} trigger="none" />
          </span>
        </Tip>
        <Refresh manager={m} />
      </div>
      {!info && m.setupAction && <Loading text={t.inspecting} />}
      <div className="inventory-list">
        {providers.map((id) => {
          const item = m.connections[id];
          return (
            <section className="provider-connection" key={id}>
              <ProviderMark id={id} />
              <div className="feature-name grow">
                <h2>{services[id].name}</h2>
                {item && <Flag {...mcpState(item)} />}
              </div>
              <div className="action-row">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={services[id].name + " · " + t.skills}
                  onClick={() => m.setPage("skills", id)}
                >
                  {t.skills} {item && item.present.length + " / " + item.names.length}
                  <Icon icon={K.ChevronRight} />
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={services[id].name + " · " + t.mcp}
                  onClick={() => m.setPage("mcp", id)}
                >
                  {t.mcp}
                  <Icon icon={K.ChevronRight} />
                </Button>
              </div>
            </section>
          );
        })}
      </div>
      {info && <Preference manager={m} info={info} />}
    </>
  );
}
