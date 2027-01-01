"use client";

import { useEffect, useRef } from "react";
import type { DocContent } from "@/lib/doc-content";
import { blobImageUrl } from "@court/core/blob-images";

export type NoticeJob = { id: string; fileName: string; content: DocContent; style?: string };

// Уведомление сторон.
export default function NoticeExporter({ job, onDone }: { job: NoticeJob | null; onDone: () => void }) {
  const doneRef = useRef<string | null>(null);
  useEffect(() => {
    if (!job || doneRef.current === job.id) return;
    doneRef.current = job.id;
    (async () => {
      try {
        const response = await fetch("/api/render/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: JSON.stringify(job.content), style: job.style, compact: true, showCase: true, purpose: "notice" }),
        });
        const data = (await response.json().catch(() => ({}))) as { pages?: { src: string }[] };
        const pages = response.ok ? (data.pages ?? []) : [];
        for (const [index, page] of pages.entries()) {
          const link = document.createElement("a");
          link.href = blobImageUrl(page.src);
          link.download = `${job.fileName}${pages.length > 1 ? `-${index + 1}` : ""}.jpeg`;
          document.body.appendChild(link);
          link.click();
          link.remove();
          if (index < pages.length - 1) await new Promise((resolve) => setTimeout(resolve, 400));
        }
      } finally {
        onDone();
      }
    })();
  }, [job, onDone]);
  return null;
}
