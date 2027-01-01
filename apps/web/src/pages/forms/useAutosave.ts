import { useCallback, useEffect, useRef, useState } from "react";

const DELAY_MS = 800;

export interface Autosave {
  // Текст ошибки, если последнее сохранение не удалось.
  error: string | null;
  retry: () => void;
}

// Автосохранение. key — то, что нужно сохранить, null — сохранять нечего.
// Запросы идут по одному; что не успело уйти до ухода со страницы, отправляется при уходе.
export function useAutosave(key: string | null, save: (key: string) => Promise<void>, onLost: () => void): Autosave {
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [repeat, setRepeat] = useState(0);
  const latest = useRef({ key, save, onLost });
  const running = useRef(false);
  const again = useRef(false);

  useEffect(() => {
    latest.current = { key, save, onLost };
  });

  const run = useCallback(async (): Promise<void> => {
    const current = latest.current.key;
    if (!current) return;
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    try {
      await latest.current.save(current);
      setFailure(null);
    } catch (err) {
      setFailure({ key: current, message: err instanceof Error ? err.message : "Не удалось сохранить" });
    } finally {
      running.current = false;
    }
    // Пока шёл запрос, появились новые правки.
    if (again.current) {
      again.current = false;
      setRepeat((value) => value + 1);
    }
  }, []);

  useEffect(() => {
    if (!key) return;
    const timer = setTimeout(() => void run(), DELAY_MS);
    return () => clearTimeout(timer);
  }, [key, repeat, run]);

  useEffect(
    () => () => {
      const { key: unsaved, save: flush, onLost: report } = latest.current;
      if (unsaved) void flush(unsaved).catch(() => report());
    },
    [],
  );

  return { error: key !== null && failure?.key === key ? failure.message : null, retry: () => void run() };
}
