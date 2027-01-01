import { createContext, useContext } from "react";
import { en } from "./en";
import { zhCN, type Dictionary } from "./zh-CN";
import { englishNotice } from "./native";

export type Language = "zh-CN" | "en";

function makeLocale(language: Language, copy: Dictionary) {
  const numbers = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
  const usd = new Intl.NumberFormat(language, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 9,
  });
  const clock = new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const day = new Intl.DateTimeFormat(language, {
    month: language === "en" ? "short" : "2-digit",
    day: "2-digit",
  });
  return {
    ...copy,
    number: numbers.format,
    usd: usd.format,
    timestamp(time: number, short = false) {
      const date = new Date(time * 1000);
      if (!Number.isFinite(date.getTime())) return "—";
      const hm = clock.format(date);
      if (short && new Date().toDateString() === date.toDateString()) return hm;
      return day.format(date).replace("/", "-") + " " + hm;
    },
    notice: language === "en" ? englishNotice : (text: string) => text,
  };
}
export const locales = { "zh-CN": makeLocale("zh-CN", zhCN), en: makeLocale("en", en) };
export type Locale = ReturnType<typeof makeLocale>;
export const LocaleContext = createContext(locales["zh-CN"]);
export function useLocale() {
  return useContext(LocaleContext);
}
