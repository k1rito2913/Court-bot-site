"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import {
  SHEET_H,
  SHEET_W,
  blockCss,
  bodyArea,
  bodyInset,
  elementsOnPage,
  layoutBoxStyle,
  layoutFonts,
  sectionKey,
  type CssRecord,
  type LayoutElement,
  type SectionKey,
  type SheetLayout,
} from "@court/core/sheet-layout";
import { SheetLayer, applyInlineStyles, type SheetLayerData } from "@court/ui";
import { htmlClass, paginate, sectionBlocks, type Block, type MeasureBlock } from "@/components/doc/DocumentPreview";
import type { DocContent } from "@/lib/doc-content";
import { DOCUMENT_SEALS, type DocumentStyleId, sealAssetSrc } from "@/lib/document-styles";
import { honorableSealSrc } from "@/lib/roles";
import { formatJudgeSignature } from "@/lib/signature";

// Лист по своему шаблону: элементы стоят там, где их поставили в редакторе.
// Текст документа по-прежнему переносится и делится на страницы, всё за краем листа обрезается.
type Props = {
  content: DocContent;
  style: DocumentStyleId;
  layout: SheetLayout;
  stateName?: string;
  targetId?: string;
  honorable?: boolean;
  honorableSeal?: string | null;
  showCase?: boolean;
  backgroundOnly?: boolean;
  onPagesChange?: (count: number) => void;
};

const PAGE_GAP = 32;
const UNITLESS = new Set(["lineHeight", "fontWeight", "opacity"]);
const noSubscribe = () => () => undefined;

function applyCss(el: HTMLElement, css: CssRecord) {
  for (const [key, value] of Object.entries(css)) {
    (el.style as unknown as Record<string, string>)[key] = typeof value === "number" && !UNITLESS.has(key) ? `${value}px` : String(value);
  }
}

// Заголовок секции: своё название из шаблона, если оно задано для этой секции.
const headingText = (body: LayoutElement, title: string) => body.sectionTitles[sectionKey(title) as SectionKey]?.trim() || title;

// В сохранённых шаблонах под реквизиты часто отведена одна строка.
// Расширяем их до фактической высоты, оставляя нижнюю границу текста на месте.
function fitMetadata(layout: SheetLayout, host: HTMLDivElement): SheetLayout {
  const body = layout.elements.find((el) => el.kind === "body" && !el.hidden);
  let top = body?.y ?? 0;
  let index = 0;
  const elements = layout.elements.map((el) => {
    if (el.kind !== "meta" || el.hidden) return el;
    const height = host.children[index++]?.clientHeight ?? 0;
    if (height <= el.h) return el;
    if (body && el.pages !== "last" && el.y <= body.y && el.x < body.x + body.w && el.x + el.w > body.x) {
      top = Math.max(top, el.y + height + 4);
    }
    return { ...el, h: height };
  });
  if (body && top > body.y) {
    elements[elements.indexOf(body)] = { ...body, y: top, h: Math.max(0, body.y + body.h - top) };
  }
  return { ...layout, elements };
}

export default function LayoutPreview(props: Props) {
  const { content, style, layout: template, stateName = "ШТАТ САН-АНДРЕАС", targetId = "document-preview", onPagesChange } = props;
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false);

  // Шрифты шаблона нужны до разбивки на страницы: от них зависит высота текста.
  const [fontsTick, setFontsTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const done = () => !cancelled && setFontsTick((t) => t + 1);
    Promise.all(layoutFonts(template).map((font) => document.fonts.load(font, "Аб Ab")))
      .then(() => document.fonts.ready)
      .then(done, done);
    return () => {
      cancelled = true;
    };
  }, [template]);

  const blocks = useMemo<Block[]>(() => (mounted ? sectionBlocks(content.sections) : []), [content.sections, mounted]);
  const body = template.elements.find((el) => el.kind === "body" && !el.hidden);
  const hostRef = useRef<HTMLDivElement>(null);
  const metaRef = useRef<HTMLDivElement>(null);
  const [result, setResult] = useState<{ layout: SheetLayout; pages: Block[][] } | null>(null);
  const layout = result?.layout ?? template;
  const pages = result?.pages;
  const caseNumber = props.showCase ? content.caseNumber : "";

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!mounted || !host || !metaRef.current) return;
    const layout = fitMetadata(template, metaRef.current);
    let next: Block[][] = [[]];
    if (body) {
      const measure: MeasureBlock = (target, block) => {
        if (block.kind === "spacer" || block.kind === "placeholder") return 0;
        const heading = block.kind === "heading";
        const css = blockCss(heading ? body.heading : body.content, body.gap);
        const wrap = document.createElement("div");
        applyCss(wrap, css.wrap);
        const inner = document.createElement(heading ? "h2" : "div");
        inner.className = heading ? "doc-text" : htmlClass("");
        applyCss(inner, css.inner);
        if (heading) inner.textContent = headingText(body, block.html);
        else {
          inner.innerHTML = block.html;
          applyInlineStyles(inner);
        }
        wrap.appendChild(inner);
        target.appendChild(wrap);
        const height = wrap.getBoundingClientRect().height;
        target.removeChild(wrap);
        return height;
      };
      const single = bodyArea(layout, "single").capacity;
      next = paginate(host, blocks, 0, 0, "", { first: single, next: single }, measure);
      if (next.length > 1) {
        // Документ длиннее страницы: текст занимает листы целиком, как во встроенных шаблонах.
        next = paginate(host, blocks, 0, 0, "", { first: bodyArea(layout, "first").capacity, next: bodyArea(layout, "middle").capacity }, measure);
        // Подписи и печать стоят на последней странице: если текст на неё не помещается, им отдаётся отдельная.
        const used = next[next.length - 1]!.reduce((sum, block) => sum + measure(host, block, ""), 0);
        if (next.length === 1 || used > bodyArea(layout, "last").capacity) next.push([]);
      }
    }
    setResult({ layout, pages: next });
  }, [mounted, blocks, template, body, fontsTick, caseNumber, content.documentCode, content.date, props.backgroundOnly]);

  useEffect(() => {
    if (pages && fontsTick > 0) onPagesChange?.(pages.length);
  }, [pages, fontsTick, onPagesChange]);

  const wrapRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    applyInlineStyles(wrapRef.current);
  });

  const seal = DOCUMENT_SEALS[style] || DOCUMENT_SEALS.SUPREME;
  const gold = honorableSealSrc({ honorableSeal: props.honorableSeal || null });
  const data: SheetLayerData = {
    title: content.title || "Название документа",
    caseNumber,
    documentCode: content.documentCode,
    date: content.date ? new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "long", year: "numeric" }).format(new Date(`${content.date.slice(0, 10)}T00:00:00`)) : "",
    stateName,
    signers: content.signers
      .filter((s) => s.name.trim() || s.position.trim())
      .map((s) => ({ name: s.name, position: s.position, signatureImage: s.signatureImage, signatureText: formatJudgeSignature(s.name) })),
    sealSrc: props.honorable ? (gold.startsWith("/") || gold.startsWith("data:") ? gold : honorableSealSrc()) : sealAssetSrc(seal.image),
    goldSeal: props.honorable,
    asset: (src) => src,
    backgroundOnly: props.backgroundOnly,
  };

  const renderBlock = (block: Block) => {
    if (!body || block.kind === "spacer" || block.kind === "placeholder") return null;
    const heading = block.kind === "heading";
    const css = blockCss(heading ? body.heading : body.content, body.gap);
    return (
      <div key={block.key} style={css.wrap as CSSProperties}>
        {heading ? (
          <h2 className="doc-text" style={css.inner as CSSProperties}>{headingText(body, block.html)}</h2>
        ) : (
          <div className={htmlClass("")} style={css.inner as CSSProperties} dangerouslySetInnerHTML={{ __html: block.html }} />
        )}
      </div>
    );
  };

  const shown = pages ?? [[]];
  const total = shown.length;
  const hostWidth = body ? Math.max(1, body.w - bodyInset(body).x) : SHEET_W;

  return (
    <div ref={wrapRef} className="w-full min-w-0">
      {mounted && (
        <div aria-hidden className="document-page pointer-events-none fixed! left-[-10000px] top-0" style={{ width: hostWidth }}>
          <div ref={hostRef} />
          <div ref={metaRef}>
            {template.elements.filter((el) => el.kind === "meta" && !el.hidden).map((el) => (
              <div key={el.id} style={{ width: el.w }}><SheetLayer element={el} data={data} /></div>
            ))}
          </div>
        </div>
      )}
      <div id={targetId} className="mx-auto" style={{ width: SHEET_W }}>
        {shown.map((page, index) => (
          <div
            key={index}
            className="document-page relative overflow-hidden"
            style={{ backgroundColor: "#fff", width: SHEET_W, height: SHEET_H, marginBottom: index === total - 1 ? 0 : PAGE_GAP }}
          >
            {elementsOnPage(layout, index, total).map((el) => {
              const area = el.kind === "body" ? bodyArea(layout, total === 1 ? "single" : index === 0 ? "first" : index === total - 1 ? "last" : "middle") : null;
              const box = area ? { ...el, y: area.y, h: area.h } : el;
              return (
                <div key={el.id} style={layoutBoxStyle(box)}>
                  <SheetLayer element={el} data={el.kind === "body" ? { ...data, body: page.map(renderBlock) } : data} />
                </div>
              );
            })}
            {total > 1 && <div className="absolute bottom-2.5 right-8 text-[10px] tracking-[.12em] text-slate-300">{index + 1} / {total}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}
