import { LocaleContext, locales } from "@/i18n";
import { useEffect } from "react";
import { AnimatePresence, LazyMotion, MotionConfig, domAnimation, m } from "motion/react";
import { Tooltip } from "radix-ui";
import { useManager } from "@/hooks/useManager";
import { usePreferences } from "@/hooks/usePreferences";
import { BatchStatus, Sidebar, TitleBar } from "@/components/Shell";
import { AnimateIcons, FeedbackIcon } from "@/components/ui/core";
import * as K from "@/components/icons";
import { Pool } from "@/components/Pool";
import { Statistics } from "@/components/Statistics";
import { Clients } from "@/components/Clients";
import { Setup } from "@/components/Setup";
import { Settings } from "@/components/Settings";
import { Dialogs } from "@/components/Dialogs";

export function App() {
  const prefs = usePreferences();
  const t = locales[prefs.language];
  const manager = useManager(prefs.language);
  const { page, toast, dialog, refresh, component } = manager;

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.key === "F5" || (event.ctrlKey && event.key.toLowerCase() === "r")) {
        event.preventDefault();
        if (dialog) return;
        if (page === "mcp" || page === "skills" || page === "settings" || page === "clients")
          void component("inspect");
        else void refresh(true);
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [dialog, page, refresh, component]);

  return (
    <LocaleContext.Provider value={t}>
      <AnimateIcons.Provider value={prefs.animate}>
        <MotionConfig
          reducedMotion={prefs.animate ? "never" : "always"}
          transition={{ duration: prefs.animate ? 0.16 : 0 }}
        >
          <LazyMotion features={domAnimation}>
            <Tooltip.Provider delayDuration={420} skipDelayDuration={100}>
              <div className="shell" data-collapsed={prefs.rail}>
                <TitleBar manager={manager} prefs={prefs} />
                <div className="workspace">
                  <Sidebar manager={manager} prefs={prefs} />
                  <div className="content">
                    <BatchStatus manager={manager} />
                    <m.main
                      key={manager.provider + page}
                      className="page"
                      initial={{ opacity: 0, y: 3 }}
                      animate={{ opacity: 1, y: 0 }}
                    >
                      {page === "pool" && <Pool manager={manager} />}
                      {page === "statistics" && <Statistics manager={manager} />}
                      {(page === "mcp" || page === "skills") && <Setup manager={manager} page={page} />}
                      {page === "clients" && <Clients manager={manager} />}
                      {page === "settings" && <Settings manager={manager} prefs={prefs} />}
                    </m.main>
                  </div>
                </div>
              </div>
              <Dialogs manager={manager} />
              <AnimatePresence>
                {toast && (
                  <m.div
                    role="status"
                    className="toast"
                    key={toast.message(t)}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                  >
                    <FeedbackIcon
                      icon={toast.warning ? K.CircleAlert : K.CircleCheck}
                      className={toast.warning ? "amber" : "green"}
                      size={18}
                    />
                    {toast.message(t)}
                  </m.div>
                )}
              </AnimatePresence>
            </Tooltip.Provider>
          </LazyMotion>
        </MotionConfig>
      </AnimateIcons.Provider>
    </LocaleContext.Provider>
  );
}
