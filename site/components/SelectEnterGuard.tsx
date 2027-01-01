"use client";

import { useEffect } from "react";

// Enter на закрытом select не отправляет форму.
export default function SelectEnterGuard() {
  useEffect(() => {
    if (typeof CSS === "undefined" || !CSS.supports("appearance: base-select")) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (event.key !== "Enter" || !(target instanceof HTMLSelectElement) || target.multiple) return;
      try {
        if (!target.matches(":open")) event.preventDefault();
      } catch {
        /* Нет base-select. */
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);
  return null;
}
