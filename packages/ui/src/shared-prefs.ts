export type Theme = "dark" | "light";

export const THEME_KEY = "sa-theme";

export const SETTINGS_SIGNAL = "sa-settings-rev";

const YEAR = 365 * 24 * 3600;

export function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  for (const part of document.cookie.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

// Общая cookie.
export function writeSharedCookie(name: string, value: string, domain?: string | null): void {
  if (typeof document === "undefined") return;
  const secure = location.protocol === "https:" ? "; Secure" : "";
  const base = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${YEAR}; SameSite=Lax${secure}`;
  if (domain) {
    document.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
    document.cookie = `${base}; Domain=${domain}`;
  } else {
    document.cookie = base;
  }
}

const asTheme = (value: string | null | undefined): Theme | null => (value === "light" || value === "dark" ? value : null);

export function readSavedTheme(): Theme {
  const fromCookie = asTheme(readCookie(THEME_KEY));
  if (fromCookie) return fromCookie;
  try {
    return asTheme(localStorage.getItem(THEME_KEY)) ?? "dark";
  } catch {
    return "dark";
  }
}

export function saveTheme(theme: Theme, domain?: string | null): void {
  writeSharedCookie(THEME_KEY, theme, domain);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Не критично.
  }
}

export function watchSharedCookie(name: string, onChange: (value: string | null) => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  let last = readCookie(name);
  const check = () => {
    const next = readCookie(name);
    if (next === last) return;
    last = next;
    onChange(next);
  };
  const onVisible = () => document.visibilityState === "visible" && check();
  const onStorage = (event: StorageEvent) => (event.key === name || event.key === null) && check();

  window.addEventListener("focus", check);
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("storage", onStorage);
  const store = (window as unknown as { cookieStore?: EventTarget }).cookieStore;
  store?.addEventListener("change", check);

  return () => {
    window.removeEventListener("focus", check);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("storage", onStorage);
    store?.removeEventListener("change", check);
  };
}

// Плавная смена темы.
export function switchThemeSmoothly(change: () => void): void {
  const root = document.documentElement;
  const apply = () => {
    root.classList.add("theme-switching");
    change();
    void root.offsetHeight;
    root.classList.remove("theme-switching");
  };
  const start = (document as Document & { startViewTransition?: (update: () => void) => unknown }).startViewTransition;
  if (!start || matchMedia("(prefers-reduced-motion: reduce)").matches) apply();
  else start.call(document, apply);
}

export function watchSavedTheme(onChange: (theme: Theme) => void): () => void {
  return watchSharedCookie(THEME_KEY, (value) => onChange(asTheme(value) ?? readSavedTheme()));
}

// Тема до первой отрисовки.
export const THEME_BOOT_SCRIPT =
  `(function(){try{var t=null,c=document.cookie.split(";");` +
  `for(var i=0;i<c.length;i++){var p=c[i].trim();if(p.indexOf("${THEME_KEY}=")===0)t=decodeURIComponent(p.slice(${THEME_KEY.length + 1}));}` +
  `if(t!=="light"&&t!=="dark")t=localStorage.getItem("${THEME_KEY}");if(t!=="light")t="dark";` +
  `if(location.pathname.indexOf("/render/")===0)t="light";document.documentElement.setAttribute("data-theme",t);}catch(e){}})();`;
