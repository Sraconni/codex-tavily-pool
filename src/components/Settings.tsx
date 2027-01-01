import { useLocale } from "@/i18n";
import type { Manager } from "@/hooks/useManager";
import type { Preferences } from "@/hooks/usePreferences";
import { api } from "@/lib/api";
import { version } from "../../package.json";
import { Icon, PageHeader, Switch, Tip } from "./ui/core";
import * as K from "./icons";

const destinations = {
  app: { name: "Research Switch", url: "https://github.com/Sraconni/research-switch" },
  icons: { name: "Kubai Icons", url: "https://github.com/kubai087/kubai-icons" },
  website: { name: "Kubai Icons", url: "https://icons.kubai.design/" },
} as const;

function AboutLink({ to, manager }: { to: keyof typeof destinations; manager: Manager }) {
  const t = useLocale();
  const { name, url } = destinations[to];
  const website = to === "website";
  const label = website ? t.website : "GitHub";
  return (
    <a
      className="settings-link"
      data-kubai-trigger=""
      href={url}
      aria-label={name + " · " + label}
      title={t.openInBrowser + "\n" + url}
      onAuxClick={(event) => event.preventDefault()}
      onClick={async (event) => {
        event.preventDefault();
        if (!(await api.openAboutLink(url).catch(() => false))) {
          manager.notify((copy) => copy.browserError, true);
        }
      }}
    >
      <Icon icon={website ? K.Globe : K.GitBranch} size={15} trigger="parent" aria-hidden="true" />
      <span>{label}</span>
    </a>
  );
}

function ProjectSection({ project, manager }: { project: "app" | "icons"; manager: Manager }) {
  const t = useLocale();
  const isApp = project === "app";
  const titleId = isApp ? "about-title" : "credits-title";
  const document = isApp ? "gpl" : "thirdParty";
  return (
    <>
      <h2 className="subheading" id={titleId}>
        {isApp ? t.about : t.credits}
      </h2>
      <section aria-labelledby={titleId}>
        <div className="setting-row project-row">
          <div className="project-info">
            <strong>{destinations[project].name}</strong>
            {isApp ? (
              <p>
                {t.appVersion(version)} <span aria-hidden="true">·</span> Windows x64
              </p>
            ) : (
              <p>{t.license("MIT")}</p>
            )}
          </div>
          <div className="about-links">
            {!isApp && <AboutLink to="website" manager={manager} />}
            <AboutLink to={project} manager={manager} />
          </div>
        </div>
        <button
          type="button"
          className="license-row"
          data-kubai-trigger=""
          onClick={() => manager.open({ kind: "license", document })}
        >
          <Icon icon={isApp ? K.FileText : K.BookOpenText} size={15} trigger="parent" aria-hidden="true" />
          {isApp ? t.license("GPL-3.0") : t.thirdPartyLicenses}
          <Icon icon={K.ChevronRight} className="ml-auto" size={15} trigger="parent" aria-hidden="true" />
        </button>
      </section>
    </>
  );
}

export function Settings({ manager: m, prefs }: { manager: Manager; prefs: Preferences }) {
  const t = useLocale();
  return (
    <div className="secondary-page settings">
      <PageHeader title={t.settings} />
      <h2 className="subheading" id="appearance-title">
        {t.appearance}
      </h2>
      <section className="appearance" aria-labelledby="appearance-title">
        <div className="setting-row">
          <span>{t.language}</span>
          <div className="theme-options segmented" role="group" aria-label={t.language}>
            {(
              [
                ["zh-CN", "简体中文"],
                ["en", "English"],
              ] as const
            ).map(([language, label]) => (
              <button
                key={language}
                lang={language}
                aria-pressed={prefs.language === language}
                onClick={() => prefs.update({ language })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="setting-row">
          <span>{t.theme}</span>
          <div className="theme-options segmented" role="group" aria-label={t.theme}>
            {(
              [
                ["system", t.system, K.Monitor],
                ["light", t.light, K.Sun],
                ["dark", t.dark, K.Moon],
              ] as const
            ).map(([key, label, icon]) => (
              <button
                key={key}
                aria-pressed={prefs.theme === key}
                onClick={() => prefs.update({ theme: key })}
              >
                <Icon icon={icon} size={14} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="setting-row">
          <div>
            <label htmlFor="settings-motion">{t.motion}</label>
            {prefs.reduce && <p id="motion-reduced">{t.reduced}</p>}
          </div>
          <Switch
            id="settings-motion"
            checked={prefs.animate}
            disabled={prefs.reduce}
            onCheckedChange={(motion) => prefs.update({ motion })}
            aria-describedby={prefs.reduce ? "motion-reduced" : undefined}
          />
        </div>
      </section>
      <h2 className="subheading" id="local-data-title">
        {t.localData}
      </h2>
      <section aria-labelledby="local-data-title">
        <div className="setting-row">
          <div>
            <strong>{t.vaultTitle}</strong>
            <p className="selectable">{m.profile?.data}</p>
          </div>
          <Tip text={t.vaultHelp}>
            <span className="vault-status green" tabIndex={0} data-kubai-trigger="">
              <Icon icon={K.ShieldCheck} size={15} trigger="parent" aria-hidden="true" />
              {t.vaultEncrypted}
            </span>
          </Tip>
        </div>
        <div className="setting-row">
          <div>
            <strong>{t.clientSettings}</strong>
            <p className="selectable">{m.info?.codex || t.checkSettings}</p>
          </div>
          <button
            type="button"
            className="settings-link"
            data-kubai-trigger=""
            onClick={() => m.setPage("clients")}
          >
            {t.viewClients}
            <Icon icon={K.ChevronRight} size={15} trigger="parent" aria-hidden="true" />
          </button>
        </div>
        {m.legacy && (
          <div className="setting-row">
            <strong>codex-tavily-pool</strong>
            {m.legacy === "available" || m.legacy === "resume" ? (
              <button className="settings-link" disabled={!!m.setupAction} onClick={m.offerUpgrade}>
                {m.legacy === "resume" ? t.resumeUpgrade : t.upgradeAccept}
                <Icon icon={K.ChevronRight} size={15} aria-hidden="true" />
              </button>
            ) : (
              <p>{m.legacy === "conflict" ? t.upgradeConflict : t.upgradeInvalid}</p>
            )}
          </div>
        )}
      </section>
      <ProjectSection project="app" manager={m} />
      <ProjectSection project="icons" manager={m} />
    </div>
  );
}
