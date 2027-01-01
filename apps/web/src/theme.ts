import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { readSavedTheme, saveTheme, switchThemeSmoothly, watchSavedTheme, type Theme } from "@court/ui/shared-prefs";

export type { Theme };

let cookieDomain: string | null = null;

export function setThemeCookieDomain(domain: string | null | undefined): void {
  cookieDomain = domain || null;
}

// Тема до первой отрисовки.
export function initTheme(): void {
  document.documentElement.setAttribute("data-theme", readSavedTheme());
}

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

const setAttribute = (theme: Theme) => document.documentElement.setAttribute("data-theme", theme);

export function currentTheme(): Theme {
  return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
}

export function showTheme(theme: Theme): void {
  if (theme === currentTheme()) return;
  setAttribute(theme);
  notify();
}

// Смена темы.
export function applyTheme(theme: Theme): void {
  saveTheme(theme, cookieDomain);
  switchThemeSmoothly(() =>
    flushSync(() => {
      setAttribute(theme);
      notify();
    }),
  );
}

if (typeof window !== "undefined") watchSavedTheme(showTheme);

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTheme(): [Theme, (theme: Theme) => void] {
  const theme = useSyncExternalStore(subscribe, currentTheme, () => "dark" as const);
  return [theme, applyTheme];
}
