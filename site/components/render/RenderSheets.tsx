"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import type { SheetLayout } from "@court/core/sheet-layout";
import DocumentPreview from "@/components/doc/DocumentPreview";
import LayoutPreview from "@/components/doc/LayoutPreview";
import WarrantSheet from "@/components/WarrantSheet";
import { normalizeDocumentStyle } from "@/lib/document-styles";
import type { DocContent } from "@/lib/doc-content";

// Листы для рендера.
const BG_ONLY_TARGET = "[&_.document-page_*:not(div:has(>header)):not(div:has(>header)_*)]";
const BACKGROUND_ONLY = `${BG_ONLY_TARGET}:!border-transparent ${BG_ONLY_TARGET}:!text-transparent ${BG_ONLY_TARGET}:![text-shadow:none]`;

type RenderWindow = Window & { __RENDER_READY__?: boolean; __RENDER_ERROR__?: string };

async function settle(root: HTMLElement) {
  await document.fonts?.ready;
  const images = Array.from(root.querySelectorAll("img"));
  await Promise.all(
    images.map((img) =>
      img.complete ? Promise.resolve() : new Promise<void>((resolve) => ((img.onload = () => resolve()), (img.onerror = () => resolve()))),
    ),
  );
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

function useReady(root: React.RefObject<HTMLDivElement | null>, ready: boolean, sheetSelector: string) {
  useEffect(() => {
    if (!ready || !root.current) return;
    let cancelled = false;
    const el = root.current;
    settle(el)
      .then(() => {
        if (cancelled) return;
        const sheets = el.querySelectorAll<HTMLElement>(sheetSelector);
        if (!sheets.length) throw new Error("Листы не найдены");
        sheets.forEach((sheet) => sheet.setAttribute("data-render-sheet", ""));
        (window as RenderWindow).__RENDER_READY__ = true;
      })
      .catch((error: unknown) => {
        (window as RenderWindow).__RENDER_ERROR__ = error instanceof Error ? error.message : "Ошибка рендера";
      });
    return () => {
      cancelled = true;
    };
  }, [ready, root, sheetSelector]);
}

export function RenderDocument(props: {
  content: DocContent;
  style: string;
  stateName: string;
  voided?: boolean;
  honorable?: boolean;
  honorableSeal?: string | null;
  documentNumber?: string | null;
  compact?: boolean;
  showCase?: boolean;
  placeholders?: boolean;
  backgroundOnly?: boolean;
  layout?: SheetLayout | null;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState(0);
  useReady(root, pages > 0, ".document-page:not([aria-hidden])");
  if (props.layout) {
    return (
      <div ref={root}>
        <LayoutPreview
          content={props.content}
          style={normalizeDocumentStyle(props.style)}
          layout={props.layout}
          stateName={props.stateName || undefined}
          showCase={props.showCase}
          honorable={props.honorable}
          honorableSeal={props.honorableSeal}
          backgroundOnly={props.backgroundOnly}
          onPagesChange={setPages}
        />
      </div>
    );
  }
  return (
    <div ref={root} className={props.backgroundOnly ? BACKGROUND_ONLY : undefined}>
      <DocumentPreview
        content={props.content}
        style={normalizeDocumentStyle(props.style)}
        stateName={props.stateName || undefined}
        fit={false}
        placeholders={Boolean(props.placeholders) && !props.backgroundOnly}
        compact={props.compact}
        showCase={props.showCase}
        voided={props.voided}
        honorable={props.honorable}
        honorableSeal={props.honorableSeal}
        documentNumber={props.documentNumber}
        onPagesChange={setPages}
      />
    </div>
  );
}

// Ордер на листе A4.
export function RenderWarrant({ warrant }: { warrant: ComponentProps<typeof WarrantSheet>["warrant"] }) {
  const root = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState<number | null>(null);
  useEffect(() => {
    const el = inner.current;
    if (!el) return;
    document.fonts?.ready.then(() => {
      const height = el.scrollHeight;
      setScale(height > 1123 ? 1123 / height : 1);
    });
  }, []);
  useReady(root, scale !== null, "[data-warrant-sheet]");
  return (
    <div ref={root}>
      <div data-warrant-sheet className="w-[794px] h-[1123px] overflow-hidden bg-(--paper-cream,#fff)">
        <div ref={inner} className="w-[794px] origin-top" style={{ transform: `scale(${scale ?? 1})` }}>
          <WarrantSheet warrant={warrant} />
        </div>
      </div>
    </div>
  );
}
