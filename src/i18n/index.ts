import { useSyncExternalStore } from "react";
import { english } from "./en";

export type Language = "pt-BR" | "en";
export type Preference = Language | "system";
const key = "luminashot.language";
const listeners = new Set<() => void>();
let preference: Preference = "system";
let system: Language = "pt-BR";

export function resolveLanguage(value: string | null | undefined): Language {
  return /^pt(?:[-_]|$)/i.test(value ?? "") ? "pt-BR" : "en";
}

export function locale(): Language {
  return preference === "system" ? system : preference;
}

export function t(text: keyof typeof english, ...args: unknown[]): string {
  const format = locale() === "en" ? english[text] : text;
  return format.replace(/\{(\d+)\}/g, (_, index) => String(args[Number(index)]));
}

function refresh() {
  document.documentElement.lang = locale();
  for (const notify of listeners) notify();
}

function readPreference() {
  let stored;
  try { stored = window.localStorage.getItem(key); } catch { /* Session only. */ }
  preference = stored === "pt-BR" || stored === "en" ? stored : "system";
  refresh();
}

export function setLanguage(value: Preference) {
  preference = value;
  try { window.localStorage.setItem(key, value); } catch { /* Session only. */ }
  refresh();
}

export function initializeLanguage(getSystemLocale?: () => Promise<string | null>) {
  async function detect() {
    system = resolveLanguage(navigator.language);
    refresh();
    if (getSystemLocale) {
      const native = await getSystemLocale().catch(() => null);
      if (native) {
        system = resolveLanguage(native);
        refresh();
      }
    }
  }
  readPreference();
  void detect();
  window.addEventListener("languagechange", detect);
  window.addEventListener("storage", event => {
    if (event.key === key || event.key === null) readPreference();
  });
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

export function useLanguage() {
  return {
    language: useSyncExternalStore(subscribe, locale),
    preference: useSyncExternalStore(subscribe, () => preference),
  };
}
