import { useLocale } from "@/i18n";
import { useState } from "react";
import { DropdownMenu } from "radix-ui";
import type { ComponentInfo } from "@/lib/api";
import { mcpState, skillState, channels } from "@/lib/pool";
import type { ConfirmSetup, Manager } from "@/hooks/useManager";
import { ActionMenu, Avatar, Button, Flag, Icon, Note, PageHeader, Switch, type IconType } from "./ui/core";
import * as K from "./icons";
import { Loading } from "./Pool";

type Props = { manager: Manager; info: ComponentInfo };

function MoreActions({ manager: m, removal }: { manager: Manager; removal?: ConfirmSetup }) {
  const t = useLocale();
  return (
    <ActionMenu label={t.moreActions} outlined disabled={!!m.setupAction}>
      <DropdownMenu.Item className="menu-item" onSelect={() => void m.component("inspect")}>
        <Icon icon={K.RotateCw} aria-hidden="true" />
        {t.refresh}
      </DropdownMenu.Item>
      {removal && (
        <>
          <DropdownMenu.Separator className="menu-rule" />
          <DropdownMenu.Item className="menu-item danger" onSelect={() => m.open(removal)}>
            <Icon icon={K.Trash} aria-hidden="true" />
            {removal.action === "uninstall" ? t.uninstall : t.removeSkills}
          </DropdownMenu.Item>
        </>
      )}
    </ActionMenu>
  );
}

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
  const tools = {
    search: { icon: K.Search, description: t.toolSearch },
    extract: { icon: K.FileText, description: t.toolExtract },
    map: { icon: K.Map, description: t.toolMap },
    crawl: { icon: K.Globe, description: t.toolCrawl },
    research: { icon: K.BookOpenText, description: t.toolResearch },
  };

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
      <section className="component-card">
        <div className="feature-line">
          <div className="component-info">
            <div className="feature-name">
              <h2>tavily_local</h2>
              <Flag {...mcpState(info)} />
            </div>
            <p>{info.migrate ? t.canMigrate : info.managed && !info.current ? t.canUpdate : t.serverHelp}</p>
          </div>
          <div className="action-row">
            <Button variant="outline" disabled={busy} onClick={() => void m.component("test")}>
              <Icon icon={K.Activity} />
              {info.current ? t.testServer : t.testBundle}
            </Button>
            <Button
              variant={info.current ? "outline" : "default"}
              disabled={busy || conflict}
              onClick={deploy}
            >
              <Icon icon={info.current ? K.RotateCw : K.Download} />
              {info.current && !info.migrate ? t.checkUpdates : action}
            </Button>
            <MoreActions
              manager={m}
              removal={
                info.managed && !info.custom
                  ? {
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
                    }
                  : undefined
              }
            />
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
      <h2 className="subheading">{t.tools}</h2>
      <section className="inventory-list" aria-label={t.tools}>
        {channels.map((slug) => (
          <div className="inventory tool-row" key={slug}>
            <Avatar icon={tools[slug].icon} />
            <strong>{t[slug]}</strong>
            <code>tavily_{slug}</code>
            <span className="description">{tools[slug].description}</span>
          </div>
        ))}
      </section>
      <p className="footnote">{t.testHelp}</p>
    </>
  );
}

function Skills({ manager: m, info }: Props) {
  const t = useLocale();
  const skills: [string, IconType, string][] = [
    ["search", K.Search, t.skillSearch],
    ["research", K.BookOpenText, t.skillResearch],
    ["entity", K.Globe, t.skillEntity],
    ["list", K.FileText, t.skillList],
    ["monitor", K.Activity, t.skillMonitor],
    ["sdk", K.Code, t.skillSdk],
  ];

  const busy = !!m.setupAction;
  const manual = !info.owned && info.manual > 0;
  const state = skillState(info);
  const installed = state.label === "installed";
  const showStatus = !installed && (info.owned || manual);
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
      <section className="component-card">
        <div className="feature-line">
          <div className="component-info">
            <div className="feature-name">
              <h2>tavily-ai/skills</h2>
              <Flag {...state}>{installed ? t.skillsFound(info.manual) : undefined}</Flag>
            </div>
            <p>
              {info.cleanup
                ? t.cleanupHelp
                : info.market
                  ? t.marketHelp(info.version)
                  : manual
                    ? t.manualHelp
                    : info.owned
                      ? ["GitHub", info.release].filter(Boolean).join(" · ")
                      : t.githubHelp}
            </p>
          </div>
          <div className="action-row">
            <Button
              variant={installed && !info.target ? "outline" : "default"}
              disabled={busy || (manual && !info.cleanup)}
              onClick={() => install()}
            >
              <Icon icon={info.owned ? K.RotateCw : K.Download} />
              {label}
            </Button>
            {!info.owned && !info.market && (
              <Button variant="outline" disabled={busy || manual} onClick={() => install(true)}>
                <Icon icon={K.Package} />
                {t.offline} {info.bundled}
              </Button>
            )}

            <MoreActions
              manager={m}
              removal={
                info.owned && !info.market && !info.cleanup
                  ? {
                      kind: "setup",
                      title: t.removeSkillsTitle,
                      action: "remove-skills",
                      accept: t.confirmRemove,
                      danger: true,
                      body: t.removeSkillsHelp + "\n\n" + info.codex + "\\skills",
                    }
                  : undefined
              }
            />
          </div>
        </div>
      </section>
      <h2 className="subheading">{t.officialSkills}</h2>
      <section className="inventory-list" aria-label={t.officialSkills}>
        {skills.map(([slug, icon, body]) => {
          const name = "tavily-" + slug;
          const exists = info.present.includes(name);
          return (
            <div key={name} className="inventory skill-row">
              <Avatar icon={icon} />
              <strong>{name}</strong>
              <span className="description">{body}</span>
              {showStatus &&
                (exists ? (
                  <Flag tone="green" label={info.owned ? "installed" : "present"} />
                ) : (
                  <span className="muted text-xs">{info.owned ? t.missing : t.notInstalled}</span>
                ))}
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
        {!info && (
          <Button
            variant="outline"
            size="sm"
            disabled={!!setupAction}
            onClick={() => void m.component("inspect")}
          >
            <Icon icon={K.RotateCw} size={15} className={setupAction === "inspect" ? "spin" : ""} />
            {t.refresh}
          </Button>
        )}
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
    </div>
  );
}
