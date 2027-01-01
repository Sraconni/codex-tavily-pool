import { DropdownMenu } from "radix-ui";
import { useLocale } from "@/i18n";
import type { Manager } from "@/hooks/useManager";
import { providers, services, type ComponentInfo, type SetupAction } from "@/lib/api";
import { mcpState, skillState } from "@/lib/pool";
import {
  ActionMenu,
  Avatar,
  Button,
  Flag,
  Icon,
  IconButton,
  Note,
  PageHeader,
  Tip,
  type IconType,
} from "./ui/core";
import { Loading } from "./Pool";
import * as K from "./icons";

type Props = { manager: Manager };
type Panel = Props & { info: ComponentInfo };

export function confirmSetup(
  m: Manager,
  info: ComponentInfo,
  action: SetupAction,
  title: string,
  body: string,
  accept: string,
  danger = false,
) {
  m.open({
    kind: "setup",
    provider: info.provider,
    review: info.review,
    action,
    title: services[info.provider].name + " · " + title,
    body,
    accept,
    danger,
  });
}

export function Refresh({ manager: m }: Props) {
  const t = useLocale();
  return (
    <IconButton
      label={t.refresh}
      icon={K.RotateCw}
      disabled={!!m.setupAction}
      spin={m.setupAction === "inspect"}
      onClick={() => void m.component("inspect")}
    />
  );
}

export function Feedback({ manager: m, all = false }: Props & { all?: boolean }) {
  const t = useLocale();
  if (m.setupAction && m.setupAction !== "inspect") {
    return (
      <Note tone="blue" icon={K.Clock}>
        {m.setupAction === "test"
          ? t.testing
          : m.setupAction === "check" || m.setupAction === "github"
            ? t.verifying
            : t.configuring}
      </Note>
    );
  }
  const target = m.lastAction?.provider;
  const info = target && (all || target === m.provider) && m.connections[target];
  let notice = "";
  if (info && info.message) {
    const messages: Record<string, string> = {
      "mcp-installed": t.mcpInstalled,
      "mcp-removed": t.mcpRemoved,
      "preference-updated": t.prefUpdated,
      "skills-installed": t.skillsInstalled,
      "skills-updated": t.skillsUpdated,
      "skills-removed": t.skillsRemoved,
      pinned: t.pinned,
      "upstream-changed": t.upstreamChanged(info.upstream.slice(0, 8)),
    };
    notice = m.lastAction?.action === "test" ? t.handshake(info.message) : (messages[info.message] ?? "");
  }
  return (
    <>
      {providers.map(
        (id) =>
          (all || id === m.provider) &&
          m.errors[id] && (
            <Note tone="danger" key={id}>
              {services[id].name} · {t.notice(m.errors[id]!)}
            </Note>
          ),
      )}
      {notice && <Note tone={info && info.message === "upstream-changed" ? "amber" : "green"}>{notice}</Note>}
    </>
  );
}

function MoreActions({ manager: m, info, skills = false }: Panel & { skills?: boolean }) {
  const t = useLocale();
  const canRemove = skills ? info.owned && !info.modified : info.managed && !info.custom;
  const remove = () => {
    if (skills) {
      confirmSetup(
        m,
        info,
        "remove-skills",
        t.removeSkillsTitle,
        t.removeSkillsHelp + "\n\n" + info.skillDir,
        t.confirmRemove,
        true,
      );
      return;
    }
    const body = [
      t.uninstallHelp(info.local),
      info.prefOwned && info.preference === info.provider && t.clearOwned,
      info.present.some((name) => info.requires[name]?.length) && t.dependentGuides,
      t.keepData,
    ]
      .filter(Boolean)
      .join(" ");
    confirmSetup(m, info, "uninstall", t.uninstallTitle, body, t.confirmUninstall, true);
  };
  return (
    <ActionMenu label={t.moreActions} outlined disabled={!!m.setupAction}>
      <DropdownMenu.Item className="menu-item" onSelect={() => void m.component("inspect")}>
        <Icon icon={K.RotateCw} />
        {t.refresh}
      </DropdownMenu.Item>
      {skills && (
        <DropdownMenu.Item className="menu-item" onSelect={() => m.setPage("clients")}>
          <Icon icon={K.Monitor} />
          {t.viewClients}
        </DropdownMenu.Item>
      )}
      {canRemove && (
        <>
          <DropdownMenu.Separator className="menu-rule" />
          <DropdownMenu.Item className="menu-item danger" onSelect={remove}>
            <Icon icon={K.Trash} />
            {skills ? t.removeSkills : t.uninstall}
          </DropdownMenu.Item>
        </>
      )}
    </ActionMenu>
  );
}

function Tools({ info }: { info: ComponentInfo }) {
  const t = useLocale();
  const tools: Record<string, [IconType, string, string]> = {
    tavily_search: [K.Search, t.search, t.toolSearch],
    tavily_extract: [K.FileText, t.extract, t.toolExtract],
    tavily_map: [K.Map, t.map, t.toolMap],
    tavily_crawl: [K.Globe, t.crawl, t.toolCrawl],
    tavily_research: [K.BookOpenText, t.research, t.toolResearch],
    web_search_exa: [K.Search, t.search, t.toolSearch],
    web_fetch_exa: [K.FileText, t.contents, t.toolExtract],
  };
  return (
    <>
      <h2 className="subheading">{t.tools}</h2>
      <section className="inventory-list" aria-label={t.tools}>
        {info.tools.map((name) => {
          const [icon, label, description] = tools[name] ?? [K.Code, t.tool, ""];
          return (
            <div className="inventory tool-row" key={name}>
              <Avatar icon={icon} />
              <strong>{label}</strong>
              <code className="selectable">{name}</code>
              <span className="description">{description}</span>
            </div>
          );
        })}
      </section>
    </>
  );
}

function hasTools(info: ComponentInfo, name: string) {
  const required = info.requires[name];
  return !required?.length || (info.current && required.every((tool) => info.tools.includes(tool)));
}

function guideStatus(info: ComponentInfo, name: string) {
  if (info.skillConflicts.includes(name)) return { label: "external", tone: "amber" } as const;
  if (!info.present.includes(name))
    return { label: info.owned ? "missing" : "notInstalled", tone: "muted" } as const;
  if (info.disabledSkills.includes(name)) return { label: "disabled", tone: "muted" } as const;
  if (!hasTools(info, name)) return { label: "needsMcp", tone: "amber" } as const;
  return { label: "installed", tone: "green" } as const;
}

function Guides({ info }: { info: ComponentInfo }) {
  const t = useLocale();
  const guides: Record<string, [IconType, string]> = {
    "tavily-search": [K.Search, t.skillSearch],
    "tavily-research": [K.BookOpenText, t.skillResearch],
    "tavily-entity": [K.Globe, t.skillEntity],
    "tavily-list": [K.FileText, t.skillList],
    "tavily-monitor": [K.Activity, t.skillMonitor],
    "tavily-sdk": [K.Code, t.skillSdk],
    "rs-exa-search": [K.Search, t.skillExa],
  };
  const missing = info.names.some((name) => !info.present.includes(name));
  return (
    <>
      <h2 className="subheading">{t.guides}</h2>
      <section className="inventory-list" aria-label={t.guides}>
        {info.names.map((name) => {
          const [icon, description] = guides[name] ?? [K.Puzzle, ""];
          const state = guideStatus(info, name);
          const tools = info.requires[name];
          return (
            <Tip key={name} text={tools?.length ? t.requires + " · " + tools.join(" · ") : ""}>
              <div className="inventory skill-row" tabIndex={tools?.length ? 0 : undefined}>
                <Avatar icon={icon} />
                <strong className="selectable">{name}</strong>
                <span className="description">{description}</span>
                {((missing && info.owned) ||
                  (state.label !== "notInstalled" && state.label !== "installed")) && <Flag {...state} />}
              </div>
            </Tip>
          );
        })}
      </section>
    </>
  );
}

function ServerPanel({ manager: m, info }: Panel) {
  const t = useLocale();
  const busy = !!m.setupAction;
  const blocked = info.custom || info.conflicts.length > 0;
  const install = info.managed ? t.enableUpdate : t.install;
  const config = info.codex + "\\config.toml";
  return (
    <>
      <section className="component-card">
        <div className="feature-line">
          <div className="component-info">
            <div className="feature-name">
              <h2>{info.local}</h2>
              <Flag {...mcpState(info)} />
            </div>
            <Tip text={t.viewClients}>
              <button
                type="button"
                className="client-link"
                aria-label={t.viewClients}
                onClick={() => m.setPage("clients")}
              >
                <Icon icon={K.Monitor} size={14} />
                {t.clients}
                <Icon icon={K.ChevronRight} size={13} />
              </button>
            </Tip>
          </div>
          <div className="action-row">
            <Tip text={t.testHelp}>
              <Button disabled={busy} variant="outline" onClick={() => void m.component("test")}>
                <Icon icon={K.Activity} />
                {t.testBundle}
              </Button>
            </Tip>
            {!info.current && !blocked && (
              <Button
                disabled={busy}
                onClick={() =>
                  confirmSetup(
                    m,
                    info,
                    "install",
                    t.deployTitle(install),
                    t.deployInfo(info.local, config),
                    t.confirmInstall,
                  )
                }
              >
                <Icon icon={K.Download} />
                {install}
              </Button>
            )}
            <MoreActions manager={m} info={info} />
          </div>
        </div>
      </section>
      {info.custom && (
        <Note tone={info.current ? "blue" : "amber"}>
          {info.current ? t.externalMatch : t.customConflict}
        </Note>
      )}
      {info.conflicts.length > 0 && (
        <Note tone="amber">
          {info.conflicts.includes("mcp") && t.mcpDuplicate}{" "}
          {info.conflicts.includes("plugin") && t.pluginDuplicate} {t.keepExternal}
        </Note>
      )}
      <Tools info={info} />
    </>
  );
}

function SkillsPanel({ manager: m, info }: Panel) {
  const t = useLocale();
  const busy = !!m.setupAction;
  const conflict = !!info.skillConflicts.length || info.modified;
  const ready = !info.conflicts.length && info.names.every((name) => hasTools(info, name));
  const state = skillState(info);
  const commit = info.revision.slice(0, 8);
  const ask = (action: "offline" | "github" | "update-skills") => {
    const updating = action === "update-skills";
    const source = action === "github" || info.repairFromGithub ? t.githubSource : t.bundleSource;
    confirmSetup(
      m,
      info,
      action,
      updating ? t.updateTitle : t.skillsTitle,
      t.installGuide(source, info.repo, commit, info.names.length, info.skillDir, info.provider),
      updating ? t.updateRepair : t.confirmInstall,
    );
  };
  return (
    <>
      <section className="component-card">
        <div className="feature-line">
          <div className="component-info">
            <div className="feature-name">
              <h2>{info.repo}</h2>
              <Flag {...state}>
                {state.label === "installed"
                  ? t.skillsFound(info.present.length, info.names.length)
                  : undefined}
              </Flag>
            </div>
            <p className="selectable">GitHub · {info.release || info.bundled || commit}</p>
          </div>
          <div className="action-row">
            {!info.owned && !conflict && ready && (
              <>
                <Button disabled={busy} variant="outline" onClick={() => ask("github")}>
                  <Icon icon={K.GitBranch} />
                  {t.installGithub}
                </Button>
                <Button disabled={busy} onClick={() => ask("offline")}>
                  <Icon icon={K.Package} />
                  {t.offline}
                </Button>
              </>
            )}
            {info.owned && info.needsUpdate && ready && !conflict && (
              <Button disabled={busy} onClick={() => ask("update-skills")}>
                {t.updateRepair}
              </Button>
            )}
            {(info.owned || conflict || !ready) && (
              <Button variant="outline" disabled={busy} onClick={() => void m.component("check")}>
                <Icon icon={K.RotateCw} />
                {t.checkUpdates}
              </Button>
            )}
            <MoreActions manager={m} info={info} skills />
          </div>
        </div>
      </section>
      {conflict && (
        <Note tone="amber">
          {info.modified ? t.editedGuides : t.manualHelp} {info.skillConflicts.join(", ")}
        </Note>
      )}
      {info.disabledSkills.length > 0 && (
        <Note tone="amber">
          {t.disabledGuides} {info.disabledSkills.join(", ")}
        </Note>
      )}
      {!ready && (
        <Note>
          {info.conflicts.length ? t.mcpConflict : t.needConnection}
          <button type="button" className="text-link" onClick={() => m.setPage("mcp")}>
            {t.manageMcp}
          </button>
        </Note>
      )}
      <Guides info={info} />
    </>
  );
}

export function Setup({ manager: m, page }: Props & { page: "mcp" | "skills" }) {
  const t = useLocale();
  const info = m.info;
  return (
    <div className="secondary-page setup">
      <PageHeader title={t[page]}>{!info && <Refresh manager={m} />}</PageHeader>
      <Feedback manager={m} />
      {info ? (
        page === "mcp" ? (
          <ServerPanel manager={m} info={info} />
        ) : (
          <SkillsPanel manager={m} info={info} />
        )
      ) : m.setupAction ? (
        <Loading text={t.inspecting} />
      ) : null}
    </div>
  );
}
