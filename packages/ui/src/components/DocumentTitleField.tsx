"use client";

import { useLayoutEffect, useRef } from "react";

type Props = { id: string; value: string; onChange: (value: string) => void; disabled?: boolean };

export function DocumentTitleField({ id, value, onChange, disabled }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);

  // В браузерах без field-sizing учитываем и переносы по ширине, и загрузку готового шаблона.
  useLayoutEffect(() => {
    const field = ref.current;
    if (!field || CSS.supports("field-sizing", "content")) return;
    const fit = () => {
      field.style.height = "auto";
      field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [value]);

  return (
    <textarea
      ref={ref}
      id={id}
      rows={1}
      className="field field-multiline min-h-0 self-start"
      disabled={disabled}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
