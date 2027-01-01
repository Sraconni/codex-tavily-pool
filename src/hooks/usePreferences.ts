import { useEffect, useLayoutEffect, useState } from "react";

import type { Language } from "@/i18n";

type Theme = "system" | "light" | "dark";
const key = "research-switch-appearance";
type Options = { language: Language; theme: Theme; motion: boolean; rail: boolean };

function restore(): Options {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "{}");
    return {
      language: value.language === "en" ? "en" : "zh-CN",
      theme: ["light", "dark"].includes(value.theme) ? value.theme : "system",
      motion: value.motion !== false,
      rail: value.rail === true,
    };
  } catch {
    return { language: "zh-CN", theme: "system", motion: true, rail: false };
  }
}

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const listener = () => setMatches(media.matches);
    media.addEventListener("change", listener);
    listener();
    return () => media.removeEventListener("change", listener);
  }, [query]);
  return matches;
}

export function usePreferences() {
  const [prefs, set] = useState(restore);
  const systemDark = useMedia("(prefers-color-scheme: dark)");
  const reduce = useMedia("(prefers-reduced-motion: reduce)");
  const compact = useMedia("(max-width: 899px)");
  const dark = prefs.theme === "system" ? systemDark : prefs.theme === "dark";
  const animate = prefs.motion && !reduce;
  useLayoutEffect(() => {
    document.documentElement.lang = prefs.language;
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.classList.toggle("still", !animate);
    try {
      localStorage.setItem(key, JSON.stringify(prefs));
    } catch {
      /* Ephemeral profile */
    }
  }, [dark, animate, prefs]);
  return {
    ...prefs,
    animate,
    dark,
    reduce,
    compact,
    update: (v: Partial<Options>) => set((prev) => ({ ...prev, ...v })),
  };
}
export type Preferences = ReturnType<typeof usePreferences>;
