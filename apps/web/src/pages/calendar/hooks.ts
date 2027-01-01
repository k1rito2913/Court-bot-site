import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "../../api/client";
import { moscowNow, wallString, wallToIso } from "../../moscow";
import { fetchRange, type CalendarResponse, type Range } from "./model";

// Заседания за видимые дни.
export function useHearings(range: Range) {
  const { start, end } = fetchRange(range);
  const from = wallToIso(start);
  const to = wallToIso(end);
  return useQuery({
    queryKey: ["public-calendar", from, to],
    queryFn: () =>
      api.get<CalendarResponse>(`/api/public/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&limit=1000`),
    select: (data: CalendarResponse): CalendarResponse => ({
      ...data,
      items: data.items.map((item) => ({ ...item, hearingAt: wallString(item.hearingAt) })),
    }),
    staleTime: 30_000,
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });
}

export function useNow(): Date {
  const [now, setNow] = useState(() => moscowNow());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(moscowNow());
      timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    };
    timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    return () => clearTimeout(timer);
  }, []);
  return now;
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", notify);
      return () => list.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

// Настройки зрителя в localStorage.
export function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writeStored(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Не критично.
  }
}
