import { useLocale } from "@/i18n";
import { useState } from "react";
import type { ComponentInfo } from "@/lib/api";
import { mcpState, skillState, channels } from "@/lib/pool";
import type { Manager } from "@/hooks/useManager";
import { Avatar, Button, Flag, Icon, Note, PageHeader, Switch, type IconType } from "./ui/core";
import * as K from "./icons";
import { Loading } from "./Pool";

type Props = { manager: Manager; info: ComponentInfo };

function Preference({ manager: m, info }: Props) {
  const t = useLocale();
  const managed = info.pref_owned;
  const manual = info.prefer && !managed;
  const disabled = manual || !!m.setupAction || !info.current;
  return (
    <div className="setting-row">
      <div className="min-w-0">
        <strong>{t.prefer}</strong>
        <p>{manual ? t.manualRule : !info.web ? t.searchOff : t.fallback}</p>
      </div>
      <Switch
        aria-label={t.prefer}
        checked={info.prefer}
        disabled={disabled}
        onCheckedChange={(enable) =>
          m.open({
            kind: "setup",
            title: enable ? t.enableRule : t.removeRule,
            accept: enable ? t.saveRule : t.clearRule,
            action: enable ? "preference-on" : "preference-off",
            body: enable ? t.addRuleHelp : t.removeRuleHelp,
          })
        }
      />
    </div>
  );
}

function Server({ manager: m, info }: Props) {
  const t = useLocale();
  const tools = [t.toolSearch, t.toolExtract, t.toolMap, t.toolCrawl, t.toolResearch];

  const [writePref, setWritePref] = useState(info.web);
  const conflict = info.custom || info.conflicts > 0;
  const busy = !!m.setupAction;
  const prefer = !info.prefer && !info.current && writePref;
  const action = info.migrate
    ? t.migrate
    : info.current
      ? t.checkUpdate
      : info.managed
        ? t.enableUpdate
        : t.install;
  const deploy = () => {
    const text = [
      t.deployInfo,
      info.market && t.deployMarket,
      info.migrate && t.deployLegacy,
      prefer && t.deployRule,
      info.codex,
    ]
      .filter(Boolean)
      .join("\n\n");
    m.open({
      kind: "setup",
      title: t.deployTitle(action),
      accept: action,
      action: prefer ? "install-prefer" : "install",
      body: text,
    });
  };
  return (
    <>
      <section className="surface">
        <div className="feature-line">
          <Avatar icon={K.Server} />
          <div className="flex-1 min-w-0">
            <div className="feature-name">
              <h2>tavily_local</h2>
              <Flag {...mcpState(info)} />
            </div>
            <p>{info.migrate ? t.canMigrate : info.managed && !info.current ? t.canUpdate : t.serverHelp}</p>
          </div>
        </div>
        {conflict && <Note tone="amber">{t.conflictHelp}</Note>}
        {info.market && (
          <Note tone="amber">
            {info.muted ? t.marketMuted : t.marketFound}
            <button className="text-link" onClick={() => m.setPage("skills")}>
              {t.seeMigration}
            </button>
          </Note>
        )}
        <div className="action-row">
          <Button disabled={busy || conflict} onClick={deploy}>
            <Icon icon={info.current ? K.RotateCw : K.Download} />
            {action}
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => void m.component("test")}>
            <Icon icon={K.Activity} />
            {info.current ? t.testServer : t.testBundle}
          </Button>
          {info.managed && !info.custom && (
            <Button
              className="ml-auto"
              variant="remove"
              disabled={busy}
              onClick={() =>
                m.open({
                  kind: "setup",
                  title: t.uninstallTitle,
                  accept: t.confirmUninstall,
                  action: "uninstall",
                  danger: true,
                  body:
                    t.uninstallHelp +
                    "\n\n" +
                    (info.migrate ? t.removeLegacy + "\n\n" : "") +
                    t.keepData +
                    "\n\n" +
                    info.codex,
                })
              }
            >
              <Icon icon={K.Trash} />
              {t.uninstall}
            </Button>
          )}
        </div>
        {info.current ? (
          <Preference manager={m} info={info} />
        ) : (
          <div className="setting-row">
            <div>
              <strong>{t.setRule}</strong>
              <p>{info.prefer ? t.ruleExists : info.web ? t.ruleInfo : t.ruleUnavailable}</p>
            </div>
            <Switch
              checked={info.prefer || writePref}
              disabled={busy || info.prefer || conflict}
              aria-label={t.setRule}
              onCheckedChange={setWritePref}
            />
          </div>
        )}
        {info.stale && (
          <div className="setting-row">
            <div>
              <strong>{t.oldRuntime}</strong>
              <p>{t.oldCache}</p>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                m.open({
                  kind: "setup",
                  title: t.cleanRuntime,
                  accept: t.confirmCleanup,
                  danger: true,
                  action: "clean-runtime",
                  body: t.cleanHelp,
                })
              }
            >
              {t.cleanCache}
            </Button>
          </div>
        )}
      </section>
      <h2 className="subheading">
        {t.tools} <span className="count">5</span>
      </h2>
      <section className="surface flush">
        {channels.map((slug, i) => (
          <div className="inventory tool-row" key={slug}>
            <span>{t[slug]}</span>
            <code>tavily_{slug}</code>
            <span>{tools[i]}</span>
          </div>
        ))}
      </section>
      <p className="footnote">{t.testHelp}</p>
    </>
  );
}

function Skills({ manager: m, info }: Props) {
  const t = useLocale();
  const skills: [string, IconType, string, string][] = [
    ["search", K.Search, t.skillSearch, "blue"],
    ["research", K.BookOpenText, t.skillResearch, "purple"],
    ["entity", K.Fingerprint, t.skillEntity, "cyan"],
    ["list", K.Files, t.skillList, "green"],
    ["monitor", K.Activity, t.skillMonitor, "amber"],
    ["sdk", K.Terminal, t.skillSdk, "indigo"],
  ];

  const busy = !!m.setupAction;
  const manual = !info.owned && info.manual > 0;
  const label = info.cleanup
    ? t.finishCleanup
    : info.market
      ? t.switchGithub
      : !info.owned
        ? t.installGithub
        : info.target
          ? info.release === info.available
            ? t.updateRepair
            : t.updateTo + info.available
          : t.checkUpdates;
  const install = (offline = false) => {
    if (info.cleanup) {
      m.open({
        kind: "setup",
        title: t.finishTitle,
        action: "finish",
        accept: t.finishCleanup,
        body: t.finishHelp,
      });
    } else if (info.owned && !info.market) {
      if (!info.target) {
        void m.component("check");
        return;
      }
      m.open({
        kind: "setup",
        title: t.updateTitle,
        accept: t.update,
        action: `update-${info.target}`,
        body: t.updateHelp(info.available, info.target.slice(0, 8)),
      });
    } else {
      const source = offline ? t.bundleSource + info.bundled : t.githubSource;
      const extra = info.market ? "\n\n" + t.migrationWarning : "";
      m.open({
        kind: "setup",
        title: info.market ? t.migrateTitle : t.skillsTitle,
        action: info.market ? "github-switch" : offline ? "offline" : "github",
        accept: info.market ? t.migrateAccept : t.confirmInstall,
        body: source + t.installSix + extra + "\n\n" + info.codex + "\\skills",
      });
    }
  };
  return (
    <>
      <section className="surface">
        <div className="feature-line">
          <Avatar icon={K.GitBranch} tone="indigo" />
          <div className="flex-1 min-w-0">
            <div className="feature-name">
              <h2>tavily-ai/skills</h2>
              <Flag {...skillState(info)} />
            </div>
            <p>
              {info.cleanup
                ? t.cleanupHelp
                : info.market
                  ? t.marketHelp(info.version)
                  : manual
                    ? t.manualHelp
                    : info.owned
                      ? t.skillsFound(info.release, info.manual)
                      : t.githubHelp}
            </p>
          </div>
        </div>
        <div className="action-row">
          <Button disabled={busy || (manual && !info.cleanup)} onClick={() => install()}>
            <Icon icon={info.owned ? K.RotateCw : K.Download} />
            {label}
          </Button>
          {!info.owned && !info.market && (
            <Button variant="outline" disabled={busy || manual} onClick={() => install(true)}>
              <Icon icon={K.Package} />
              {t.offline} {info.bundled}
            </Button>
          )}
          {info.owned && !info.market && !info.cleanup && (
            <Button
              className="ml-auto"
              variant="remove"
              disabled={busy}
              onClick={() =>
                m.open({
                  kind: "setup",
                  title: t.removeSkillsTitle,
                  action: "remove-skills",
                  accept: t.confirmRemove,
                  danger: true,
                  body: t.removeSkillsHelp + "\n\n" + info.codex + "\\skills",
                })
              }
            >
              <Icon icon={K.Trash} />
              {t.removeSkills}
            </Button>
          )}
        </div>
      </section>
      <h2 className="subheading">
        {t.officialSkills} <span className="count">6</span>
      </h2>
      <section className="surface flush">
        {skills.map(([slug, icon, body, tone]) => {
          const name = "tavily-" + slug;
          const exists = info.present.includes(name);
          return (
            <div key={name} className="inventory skill-row">
              <Avatar icon={icon} tone={tone} />
              <strong>{name}</strong>
              <span>{body}</span>
              {exists ? (
                <Flag tone="green" label={info.owned ? "installed" : "present"} />
              ) : (
                <span className="muted text-xs">{info.owned ? t.missing : t.notInstalled}</span>
              )}
            </div>
          );
        })}
      </section>
      <p className="footnote">{t.restart}</p>
    </>
  );
}

export function Setup({ manager: m, page }: { manager: Manager; page: "mcp" | "skills" }) {
  const t = useLocale();
  const { info, setupAction, setupError, lastAction } = m;
  const mcp = page === "mcp";
  const relevant =
    lastAction &&
    lastAction !== "inspect" &&
    mcp ===
      [
        "install",
        "install-prefer",
        "uninstall",
        "preference-on",
        "preference-off",
        "test",
        "clean-runtime",
      ].includes(lastAction);
  const progress = setupAction?.endsWith("-switch")
    ? t.migrating
    : setupAction === "check" || setupAction === "github" || setupAction?.startsWith("update-")
      ? t.verifying
      : setupAction === "test"
        ? t.testing
        : t.configuring;
  return (
    <div className="secondary-page setup-page">
      <PageHeader title={mcp ? t.mcp : t.skills}>
        <Button
          variant="outline"
          size="sm"
          disabled={!!setupAction}
          onClick={() => void m.component("inspect")}
        >
          <Icon icon={K.RotateCw} size={15} className={setupAction === "inspect" ? "spin" : ""} />
          {t.refresh}
        </Button>
      </PageHeader>
      {!info && setupAction && <Loading text={t.inspecting} />}
      {setupError && (!info || relevant || lastAction === "inspect") && (
        <Note tone="danger">{t.notice(setupError)}</Note>
      )}
      {info && setupAction && (
        <Note tone="blue" icon={K.Clock}>
          {progress}
        </Note>
      )}
      {info && !setupAction && !setupError && relevant && info.message && (
        <Note tone="green">{t.notice(info.message)}</Note>
      )}
      {info && (mcp ? <Server manager={m} info={info} /> : <Skills manager={m} info={info} />)}
      {info && (
        <div className="config-path selectable">
          <Icon icon={K.Folder} size={14} /> {info.codex}
        </div>
      )}
    </div>
  );
}
