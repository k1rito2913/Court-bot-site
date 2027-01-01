"use client";

import { useState } from "react";

export default function BbcodeCopy({
  text,
  label = "Копировать BBCode",
}: {
  text: string;
  label?: string;
}) {
  const [ok, setOk] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setOk(true);
      setTimeout(() => setOk(false), 1600);
    } catch {
      setOk(false);
    }
  }

  return (
    <button type="button" className="btn btn-secondary" onClick={copy}>
      {ok ? "Скопировано" : label}
    </button>
  );
}
