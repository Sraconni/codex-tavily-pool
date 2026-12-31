import { useLocale } from "@/i18n";
import type { Manager } from "@/hooks/useManager";
import type { Preferences } from "@/hooks/usePreferences";
import { api } from "@/lib/api";
import { version } from "../../package.json";
import { Button, Icon, PageHeader, Switch } from "./ui/core";
import * as K from "./icons";

const destinations = {
  app: { name: "codex-tavily-pool", url: "https://github.com/Sraconni/codex-tavily-pool" },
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
      className="about-link"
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
      <Icon icon={website ? K.Globe : K.GitBranch} size={16} trigger="parent" aria-hidden="true" />
      <span>{label}</span>
    </a>
  );
}

function ProjectSection({ project, manager }: { project: "app" | "icons"; manager: Manager }) {
  const t = useLocale();
  const isApp = project === "app";
  const titleId = isApp ? "about-title" : "credits-title";
  const license = t.license(isApp ? "GPL-3.0" : "MIT");
  return (
    <>
      <h2 className="subheading" id={titleId}>
        {isApp ? t.about : t.credits}
      </h2>
      <section className="surface flush" aria-labelledby={titleId}>
        <div className="setting-row">
          <div>
            <strong>{destinations[project].name}</strong>
            <p>
              {isApp ? (
                <>
                  <button
                    type="button"
                    className="license-link"
                    onClick={() => manager.open({ kind: "license", document: "gpl" })}
                  >
                    {license}
                  </button>
                  {` · ${version} · Windows x64`}
                </>
              ) : (
                license
              )}
            </p>
          </div>
          <div className="about-links">
            {!isApp && <AboutLink to="website" manager={manager} />}
            <AboutLink to={project} manager={manager} />
          </div>
        </div>
        {!isApp && (
          <button
            type="button"
            className="license-row"
            data-kubai-trigger=""
            onClick={() => manager.open({ kind: "license", document: "thirdParty" })}
          >
            <Icon icon={K.BookOpenText} size={16} trigger="parent" aria-hidden="true" />
            {t.thirdPartyLicenses}
            <Icon icon={K.ChevronRight} className="ml-auto" size={15} trigger="parent" aria-hidden="true" />
          </button>
        )}
      </section>
    </>
  );
}

export function Settings({ manager: m, prefs }: { manager: Manager; prefs: Preferences }) {
  const t = useLocale();
  return (
    <div className="secondary-page settings">
      <PageHeader title={t.settings} />
      <h2 className="subheading">{t.appearance}</h2>
      <div className="surface flush">
        <div className="setting-row">
          <div>
            <strong>{t.language}</strong>
            <p>{t.languageHelp}</p>
          </div>
          <div className="theme-options language-options" role="group" aria-label={t.language}>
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
          <div>
            <strong>{t.theme}</strong>
            <p>{t.themeHelp}</p>
          </div>
          <div className="theme-options" role="group" aria-label={t.theme}>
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
                <Icon icon={icon} size={15} />
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="setting-row">
          <div>
            <strong>{t.motion}</strong>
            <p>{prefs.reduce ? t.reduced : t.motionHelp}</p>
          </div>
          <Switch
            checked={prefs.animate}
            disabled={prefs.reduce}
            onCheckedChange={(motion) => prefs.update({ motion })}
            aria-label={t.motion}
          />
        </div>
      </div>
      <h2 className="subheading">{t.localData}</h2>
      <div className="surface flush">
        <div className="setting-row">
          <div>
            <strong>{t.vaultTitle}</strong>
            <p>{t.vaultHelp}</p>
            <p className="selectable">{m.profile?.data}</p>
          </div>
          <Icon icon={K.ShieldCheck} className="green" size={21} />
        </div>
        <div className="setting-row">
          <div>
            <strong>{t.codexSettings}</strong>
            <p className="selectable">{m.info?.codex || t.checkSettings}</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => m.setPage("mcp")}>
            {t.manageMcp} <Icon icon={K.ChevronRight} size={14} />
          </Button>
        </div>
      </div>
      <ProjectSection project="app" manager={m} />
      <ProjectSection project="icons" manager={m} />
    </div>
  );
}
