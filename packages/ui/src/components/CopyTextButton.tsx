import { useEffect, useState, type PointerEvent, type MouseEvent } from "react";

export function CopyTextButton({ text, className = "" }: { text: string; className?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "error">("idle");
  const isEmpty = text.trim().length === 0;

  useEffect(() => {
    setState("idle");
  }, [text]);

  useEffect(() => {
    if (state === "idle") return;
    const timer = window.setTimeout(() => setState("idle"), 2_000);
    return () => window.clearTimeout(timer);
  }, [state, text]);

  const stop = (event: PointerEvent<HTMLButtonElement> | MouseEvent<HTMLButtonElement>) => event.stopPropagation();
  const copy = async () => {
    if (isEmpty) return;
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("error");
    }
  };

  const message = state === "copied" ? "Заметка скопирована" : state === "error" ? "Не удалось скопировать заметку" : "";

  return (
    <button
      type="button"
      className={`nodrag nopan inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-rule bg-panel text-muted transition-colors hover:bg-elevated hover:text-ink focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-panel disabled:hover:text-muted ${state === "copied" ? "text-ok" : state === "error" ? "text-danger" : ""} ${className}`}
      aria-label="Скопировать заметку"
      title={message || "Скопировать заметку"}
      disabled={isEmpty}
      onPointerDown={stop}
      onMouseDown={stop}
      onClick={(event) => {
        event.stopPropagation();
        void copy();
      }}
    >
      {state === "copied" ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m5 12 4 4L19 6" />
        </svg>
      ) : state === "error" ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <path d="M12 8v5M12 17h.01" />
          <circle cx="12" cy="12" r="10" />
        </svg>
      ) : (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <rect x="8" y="8" width="13" height="13" rx="2" />
          <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
        </svg>
      )}
      <span className="sr-only" aria-live="polite">{message}</span>
    </button>
  );
}
