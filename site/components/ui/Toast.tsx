"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";

// Сообщения.
export type ToastTone = "ok" | "error" | "info";
type Toast = { id: number; text: string; tone: ToastTone };
type Show = (text: string, tone?: ToastTone) => void;

const ToastContext = createContext<Show>(() => undefined);

export function useToast() {
  return useContext(ToastContext);
}

const LIFETIME_MS = 5000;
const TONE: Record<ToastTone, string> = { error: "toast-error", info: "toast-info", ok: "toast-ok" };

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);

  const show = useCallback<Show>((text, tone = "info") => {
    if (!text) return;
    const id = Date.now() + Math.random();
    setItems((current) => [...current.slice(-3), { id, text, tone }]);
    window.setTimeout(() => setItems((current) => current.filter((item) => item.id !== id)), LIFETIME_MS);
  }, []);

  const value = useMemo(() => show, [show]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-stack" role="status" aria-live="polite">
        {items.map((item) => (
          <div key={item.id} className={`toast ${TONE[item.tone]}`}>
            <span className="toast-text">{item.text}</span>
            <button type="button" className="toast-close" aria-label="Закрыть сообщение" onClick={() => setItems((current) => current.filter((x) => x.id !== item.id))}>
              ✕
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
