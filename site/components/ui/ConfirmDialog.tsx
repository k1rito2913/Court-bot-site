"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

// Окно подтверждения.
export type ConfirmOptions = {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "default" | "danger";
  icon?: "trash" | "warning";
};

const ICONS = {
  trash: "M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6",
  warning: "M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01",
} as const;

type Ask = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<Ask>(async () => false);

export function useConfirm() {
  return useContext(ConfirmContext);
}

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [request, setRequest] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((value: boolean) => void) | null>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);

  const close = useCallback((result: boolean) => {
    resolver.current?.(result);
    resolver.current = null;
    setRequest(null);
  }, []);

  const ask = useCallback<Ask>(
    (options) =>
      new Promise<boolean>((resolve) => {
        resolver.current?.(false);
        resolver.current = resolve;
        setRequest(options);
      }),
    [],
  );

  useEffect(() => {
    if (!request) return;
    confirmButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [request, close]);

  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      {request && (
        <div className="modal-backdrop print:hidden!" onMouseDown={(event) => event.target === event.currentTarget && close(false)}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
            <div className="modal-header">
              {(request.icon || request.tone === "danger") && (
                <span className={`modal-icon ${request.tone === "danger" ? "modal-icon-danger" : ""}`} aria-hidden>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d={ICONS[request.icon || "warning"]} />
                  </svg>
                </span>
              )}
              <h2 id="confirm-title" className="modal-title">{request.title}</h2>
            </div>
            {request.description && <p className="modal-description">{request.description}</p>}
            <div className="modal-actions">
              <button type="button" className="btn btn-secondary" onClick={() => close(false)}>
                {request.cancelLabel || "Отмена"}
              </button>
              <button ref={confirmButton} type="button" className={request.tone === "danger" ? "btn btn-danger" : "btn btn-primary"} onClick={() => close(true)}>
                {request.confirmLabel || "Подтвердить"}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}