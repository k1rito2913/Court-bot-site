import { useEffect, useRef, useState } from "react";

const normalizeName = (name: string) => name.replace(/\s+/g, " ").trim().toLocaleLowerCase("ru-RU");

export const sameName = (a: string, b: string) => normalizeName(a) === normalizeName(b);

export function matchRoster<T extends { name: string }>(value: string, roster: T[]): T[] {
  const query = normalizeName(value);
  const exact = roster.some((r) => sameName(value, r.name));
  return query && !exact ? roster.filter((r) => r.name.toLocaleLowerCase("ru-RU").includes(query)) : roster;
}

export function useSignerPicker<T extends { name: string }>({ value, roster, taken }: { value: string; roster: T[]; taken: string[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Element)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  return {
    open,
    setOpen,
    box,
    found: matchRoster(value, roster),
    isTaken: (name: string) => taken.some((t) => sameName(t, name)),
    isSelected: (name: string) => sameName(value, name),
  };
}
