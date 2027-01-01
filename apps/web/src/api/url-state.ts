import { useCallback, useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";

// Вкладка в адресе.
export function useUrlParam<T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: T,
  resets: (value: T) => string[] = () => [],
): [T, (value: T) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get(key);
  const value = raw !== null && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;

  const resetsRef = useRef(resets);
  useEffect(() => {
    resetsRef.current = resets;
  });

  const setValue = useCallback(
    (next: T) =>
      setParams((prev) => {
        const out = new URLSearchParams(prev);
        for (const stale of resetsRef.current(next)) out.delete(stale);
        if (next === fallback) out.delete(key);
        else out.set(key, next);
        return out;
      }),
    [key, fallback, setParams],
  );

  return [value, setValue];
}

export function useUrlText(key: string): [string, (value: string) => void] {
  const [params, setParams] = useSearchParams();
  const value = params.get(key) ?? "";
  const setValue = useCallback(
    (next: string) =>
      setParams(
        (prev) => {
          const out = new URLSearchParams(prev);
          if (next) out.set(key, next);
          else out.delete(key);
          return out;
        },
        { replace: true },
      ),
    [key, setParams],
  );
  return [value, setValue];
}

const APP_NAME = "Веб-панель управления";

export function usePageTitle(title?: string | null) {
  useEffect(() => {
    document.title = title || APP_NAME;
    return () => {
      document.title = APP_NAME;
    };
  }, [title]);
}
