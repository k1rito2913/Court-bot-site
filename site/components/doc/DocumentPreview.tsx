"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import JudgeSignature from "@/components/JudgeSignature";
import OfficialSeal from "@/components/OfficialSeal";
import type { DocContent } from "@/lib/doc-content";
import { DOCUMENT_SEALS, type DocumentStyleId, isAppealStyle } from "@/lib/document-styles";
import { honorableSealSrc } from "@/lib/roles";
import { applyInlineStyles, DocumentMeta, sanitizeHtml } from "@court/ui";

export type PreviewProps = {
  content: DocContent;
  style: DocumentStyleId;
  stateName?: string;
  targetId?: string;
  fit?: boolean;
  placeholders?: boolean;
  voided?: boolean;
  honorable?: boolean;
  honorableSeal?: string | null;
  documentNumber?: string | null;
  compact?: boolean;
  showCase?: boolean;
  below?: React.ReactNode;
  onPagesChange?: (count: number) => void;
};

const PAGE_W = 794;
const PAGE_H = 1123;
const PAGE_PAPER = "#fff";

const PAD_BOTTOM = 20;
const NEXT_PAGE_TOP = 32;
const PAGE_GAP = 32;
const CAPACITY_FIRST = PAGE_H - PAD_BOTTOM;
const CAPACITY_NEXT = PAGE_H - NEXT_PAGE_TOP - PAD_BOTTOM;
const MIN_SPLIT = 0;
const COURT_NAMES: Record<DocumentStyleId, string> = {
  SUPREME: "Верховный суд",
  FEDERAL_DECISION: "Федеральный суд",
  APPEAL_DECISION: "Апелляционный суд",
  CASSATION_DECISION: "Кассационный суд",
};
const INLINE = new Set(["B", "STRONG", "I", "EM", "U", "S", "SPAN", "MARK", "SUB", "SUP", "FONT", "BR"]);

export type Block = { key: string; kind: "heading" | "html" | "placeholder" | "spacer"; html: string; breakBefore?: boolean };

export const HEADING_CLASS = `doc-text pb-2 pt-2 text-center font-sans text-sm font-semibold uppercase tracking-[.12em] text-black`;
const PLACEHOLDER_CLASS = "pb-3 font-sans text-[15px] leading-7 text-slate-900";
const RICH_TEXT = [
  "[&_div]:mx-0 [&_div]:mb-1.5 [&_div]:mt-0 [&_div]:wrap-anywhere [&_div]:[word-break:break-word]",
  "[&_p]:mx-0 [&_p]:mb-2 [&_p]:mt-0 [&_p]:wrap-anywhere [&_p]:[word-break:break-word]",
  "[&_ol]:mx-0 [&_ol]:mb-1 [&_ol]:mt-0 [&_ol]:list-decimal [&_ol]:pl-[22px] [&_ul]:mx-0 [&_ul]:mb-1 [&_ul]:mt-0 [&_ul]:list-disc [&_ul]:pl-[22px]",
  "[&.text-center_ol]:list-inside [&.text-center_ol]:pl-0 [&.text-center_ul]:list-inside [&.text-center_ul]:pl-0",
  "[&_li.doc-continued]:list-none [&_li]:wrap-anywhere",
  "**:[[style*=background]]:bg-transparent! [&_mark]:bg-transparent [&_mark]:text-inherit",
].join(" ");
export const htmlClass = (align: string) => `${RICH_TEXT} pb-0 font-sans text-[13px] text-black ${align}`;

// Разделы документа как блоки для разбивки на страницы.
export function sectionBlocks(sections: DocContent["sections"]): Block[] {
  const result: Block[] = [];
  sections.forEach((section) => {
    const blocks: Block[] = [];
    if (section.title.trim()) blocks.push({ key: `${section.id}:h`, kind: "heading", html: section.title.trim() });
    const parts = splitSection(sanitizeHtml(section.html));
    parts.forEach((html, i) => blocks.push({ key: `${section.id}:${i}`, kind: "html", html }));
    if (!blocks.length && section.newPage) blocks.push({ key: `${section.id}:s`, kind: "spacer", html: "" });
    if (section.newPage && blocks[0]) blocks[0] = { ...blocks[0], breakBefore: true };
    result.push(...blocks);
  });
  return result;
}

// Разбивка раздела на блоки.
function splitSection(html: string): string[] {
  const box = document.createElement("div");
  box.innerHTML = html;
  const out: string[] = [];
  let inline = "";
  const flush = () => {
    if (inline.replace(/<br\s*\/?>/gi, "").trim()) out.push(`<p>${inline}</p>`);
    inline = "";
  };
  box.childNodes.forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      inline += (node.textContent || "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (INLINE.has(el.tagName)) {
      inline += el.outerHTML;
      return;
    }
    flush();
    if (el.tagName === "OL" || el.tagName === "UL") {
      const start = Number(el.getAttribute("start") || 1);
      Array.from(el.children).forEach((li, i) => out.push(el.tagName === "OL" ? `<ol start="${start + i}">${li.outerHTML}</ol>` : `<ul>${li.outerHTML}</ul>`));
    } else out.push(el.outerHTML);
  });
  flush();
  return out;
}

const plainText = (html: string) => {
  const box = document.createElement("div");
  box.innerHTML = html;
  return box.textContent || "";
};

function splitBlockHtml(html: string, offset: number): [string, string] {
  const box = document.createElement("div");
  box.innerHTML = html;
  const root = (box.firstElementChild as HTMLElement | null) ?? box;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let seen = 0;
  let node: Text | null = null;
  let local = 0;
  while (walker.nextNode()) {
    const text = walker.currentNode as Text;
    if (seen + text.data.length >= offset) {
      node = text;
      local = offset - seen;
      break;
    }
    seen += text.data.length;
  }
  if (!node) return [html, ""];
  const range = document.createRange();
  range.setStart(node, local);
  range.setEnd(root, root.childNodes.length);
  const tail = root.cloneNode(false) as HTMLElement;
  tail.appendChild(range.extractContents());
  const first = document.createTreeWalker(tail, NodeFilter.SHOW_TEXT).nextNode() as Text | null;
  if (first) first.data = first.data.replace(/^\s+/, "");
  tail.querySelector("li")?.classList.add("doc-continued");
  return [root === box ? box.innerHTML : root.outerHTML, tail === box ? tail.innerHTML : tail.outerHTML];
}

function classFor(block: Block, align: string) {
  return block.kind === "heading" ? HEADING_CLASS : block.kind === "placeholder" ? PLACEHOLDER_CLASS : block.kind === "spacer" ? "" : htmlClass(align);
}

export function measure(host: HTMLElement, block: Block, align: string) {
  if (block.kind === "spacer") return 0;
  const el = document.createElement(block.kind === "heading" ? "h2" : "div");
  el.className = classFor(block, align);
  if (block.kind === "html") {
    el.innerHTML = block.html;
    applyInlineStyles(el);
  }
  else el.textContent = block.html;
  const box = document.createElement("div");
  box.className = "flow-root";
  box.appendChild(el);
  host.appendChild(box);
  const height = box.getBoundingClientRect().height;
  host.removeChild(box);
  return height;
}

export type MeasureBlock = (host: HTMLElement, block: Block, align: string) => number;

function fitOffset(host: HTMLElement, block: Block, free: number, align: string, measureBlock: MeasureBlock = measure) {
  const text = plainText(block.html);
  let lo = 1;
  let hi = text.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [head] = splitBlockHtml(block.html, mid);
    if (measureBlock(host, { ...block, html: head }, align) <= free) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (best > 0 && best < text.length) {
    const space = text.lastIndexOf(" ", best);
    if (space > 0 && best - space < 80) best = space + 1;
  }
  return best;
}

export function paginate(
  host: HTMLElement,
  blocks: Block[],
  headerHeight: number,
  footerHeight: number,
  align: string,
  capacities: { first: number; next: number } = { first: CAPACITY_FIRST, next: CAPACITY_NEXT },
  measureBlock: MeasureBlock = measure,
): Block[][] {
  const pages: Block[][] = [[]];
  let used = headerHeight;
  const current = () => pages[pages.length - 1];
  const capacity = () => (pages.length === 1 ? capacities.first : capacities.next);
  const nextPage = () => {
    pages.push([]);
    used = 0;
  };
  const queue = [...blocks];
  let guard = 0;
  while (queue.length && guard++ < 10_000) {
    const block = queue.shift()!;
    if (block.breakBefore && current().length) nextPage();
    const height = measureBlock(host, block, align);
    const free = capacity() - used;

    if (block.kind === "heading") {
      const next = queue[0];
      const need = height + (next && !next.breakBefore ? Math.min(measureBlock(host, next, align), MIN_SPLIT) : 0);
      if (need > free && current().length) nextPage();
      current().push(block);
      used += height;
      continue;
    }
    if (height <= free) {
      current().push(block);
      used += height;
      continue;
    }
    if (block.kind === "html" && free >= MIN_SPLIT) {
      const total = plainText(block.html).length;
      const offset = fitOffset(host, block, free, align, measureBlock);
      if (offset > 0 && offset < total) {
        const [head, tail] = splitBlockHtml(block.html, offset);
        current().push({ ...block, key: `${block.key}:a`, html: head });
        nextPage();
        queue.unshift({ ...block, key: `${block.key}:b`, html: tail, breakBefore: false });
        continue;
      }
    }
    if (current().length) {
      nextPage();
      queue.unshift({ ...block, breakBefore: false });
      continue;
    }
    current().push(block);
    used += height;
  }
  if (used + footerHeight > capacity()) nextPage();
  return pages;
}

const noSubscribe = () => () => undefined;

export default function DocumentPreview(props: PreviewProps) {
  const { content, style, stateName = "ШТАТ САН-АНДРЕАС", targetId = "document-preview", fit = true, below, onPagesChange } = props;
  // Только в браузере.
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false);
  const [fontsTick, setFontsTick] = useState(0);
  useEffect(() => {
    document.fonts?.ready.then(() => setFontsTick((t) => t + 1)).catch(() => undefined);
  }, []);

  const align = "text-justify";
  const blocks = useMemo<Block[]>(() => {
    if (!mounted) return [];
    return sectionBlocks(content.sections);
  }, [content.sections, mounted]);

  const measureRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<Block[][]>([]);
  const signers = content.signers.filter((s) => s.name.trim() || s.position.trim());
  const layoutKey = JSON.stringify([content.title, content.documentCode, content.caseNumber, content.date, props.showCase, signers, style, stateName, props.honorable, props.documentNumber, fontsTick]);

  useLayoutEffect(() => {
    const root = measureRef.current;
    const host = hostRef.current;
    if (!mounted || !root || !host) return;
    const header = root.querySelector<HTMLElement>("[data-measure='header']")?.getBoundingClientRect().height ?? 300;
    const footer = root.querySelector<HTMLElement>("[data-measure='footer']")?.getBoundingClientRect().height ?? 240;
    const next = paginate(host, blocks, header, footer, align);
    setPages((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, [mounted, blocks, align, layoutKey]);

  useEffect(() => {
    onPagesChange?.(Math.max(1, pages.length));
  }, [pages.length, onPagesChange]);

  const wrapRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    applyInlineStyles(wrapRef.current);
  });
  const [scale, setScale] = useState(1);
  useEffect(() => {
    if (!fit || !wrapRef.current) return;
    const el = wrapRef.current;
    const update = () => setScale(Math.min(1, el.clientWidth / PAGE_W));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);

  const seal = DOCUMENT_SEALS[style] || DOCUMENT_SEALS.SUPREME;
  const pageClass = `document-page relative flex flex-col overflow-hidden px-8 pb-7`;
  const shown = pages.length ? pages : [blocks];

  const renderBlock = (block: Block) => {
    if (block.kind === "spacer") return null;
    if (block.kind === "heading") return <h2 key={block.key} className={HEADING_CLASS}>{block.html}</h2>;
    if (block.kind === "placeholder") return <div key={block.key} className={PLACEHOLDER_CLASS}>{block.html}</div>;
    return <div key={block.key} className={htmlClass(align)} dangerouslySetInnerHTML={{ __html: block.html }} />;
  };

  const formattedDate = content.date ? new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "long", year: "numeric" }).format(new Date(`${content.date.slice(0, 10)}T00:00:00`)) : "";

  const header = (
    <>
      <div>
      {isAppealStyle(style) && (
        <div className="mb-7 flex items-center justify-between border-b border-[#c5a159] pb-4 text-[10px] font-bold uppercase tracking-[.18em] text-[#173c62]">
          <span>Judicial Department</span>
          <span>Official Record</span>
        </div>
      )}
      <header className="mb-5 text-center">
        <div className="mx-auto mt-5 mb-5 flex h-20 w-20 items-center justify-center">
          <img src="/assets/court-emblem.png" className="h-20 w-20 object-contain" alt="Court emblem" />
        </div>
        <div className={`doc-text text-[10px] font-bold uppercase tracking-[.28em] text-[#7a1f2b]`}>{stateName}</div>
        <div className={`doc-text mt-2 font-sans text-lg font-bold uppercase tracking-[.11em] text-[#12243a]`}>{COURT_NAMES[style]}</div>
        <div className="mx-auto mt-2 text-[11px] uppercase tracking-[.2em] text-[#12243a]">Судебная система</div>
        <div className="mx-auto mt-4 h-[2px] w-44 bg-[#7a1f2b]" />
      </header>
      </div>
      <div className="text-center">
        <h1 className={`doc-text whitespace-pre-line font-sans pb-3 font-bold uppercase leading-tight tracking-[.02em] text-black`}>{content.title || "Название документа"}</h1>
        <div className="pb-2 text-sm leading-tight" style={{ fontFamily: '"Times New Roman", serif' }}>
          <DocumentMeta caseNumber={props.showCase ? content.caseNumber : ""} documentCode={content.documentCode} date={formattedDate} />
        </div>
      </div>
    </>
  );

  const footer = (
    <footer className={`border-t border-slate-200 ${props.compact ? "pt-5" : "pt-0"}`}>
      <div className="grid grid-cols-3 items-end gap-6">
        <div className={`min-w-0 ${props.compact ? "space-y-3" : "space-y-5"}`}>
          {(signers.length ? signers : [{ name: "", position: "" }]).map((signer, i) => (
            <div key={i} className="min-w-0">
              <div className={`doc-text font-sans text-base font-bold`}>{signer.name || "Подписант"}</div>
              <div className={`doc-text mt-1 text-sm text-slate-500`}>{signer.position || "Должность"}</div>
              {signer.signatureImage ? (
                <img src={signer.signatureImage} className="mt-1 max-h-14 max-w-56 object-contain object-left" alt={`Подпись: ${signer.name || "подписант"}`} />
              ) : (
                <JudgeSignature name={signer.name} className="mt-1 text-[30px]" />
              )}
            </div>
          ))}
        </div>
        <div className="min-w-0 text-center" />
        <div className="flex justify-end">
          <OfficialSeal
            image={props.honorable ? honorableSealSrc({ honorableSeal: props.honorableSeal || null }) : seal.image}
            title={props.honorable ? "The Honorable" : seal.title}
            subtitle={props.honorable ? "Достопочтенный" : seal.judge}
            gold={props.honorable}
          />
        </div>
      </div>
    </footer>
  );

  const totalHeight = shown.length * (PAGE_H + PAGE_GAP) - PAGE_GAP;

  return (
    <div ref={wrapRef} className="w-full min-w-0">
      {mounted && (
        <div ref={measureRef} aria-hidden className={`${pageClass} pointer-events-none fixed! left-[-10000px] top-0 h-auto! overflow-visible!`} style={{ width: PAGE_W }}>
          <div data-measure="header">{header}</div>
          <div ref={hostRef} />
          <div data-measure="footer" className="pt-4">{footer}</div>
        </div>
      )}
      <div className="mx-auto" style={fit ? { width: PAGE_W * scale } : { width: PAGE_W }}>
        <div style={fit ? { height: totalHeight * scale } : undefined}>
          <div id={targetId} data-preview-scale style={fit ? { width: PAGE_W, transform: `scale(${scale})`, transformOrigin: "top left" } : { width: PAGE_W }}>
            {shown.map((page, index) => {
              return (
              <div key={index} className={`${pageClass} z-0 shadow-[0_28px_75px_rgba(7,21,37,.17)]`} style={{ backgroundColor: PAGE_PAPER, width: PAGE_W, height: PAGE_H, marginBottom: index === shown.length - 1 ? 0 : PAGE_GAP }}>
                {index === 0 && header}
                <main className={`min-w-0 ${index === 0 ? "mt-0" : "mt-8"}`}>{page.map(renderBlock)}</main>
                {index === shown.length - 1 && <div className="mt-auto pt-0">{footer}</div>}
                {shown.length > 1 && <div className="absolute bottom-2.5 right-8 text-[10px] tracking-[.12em] text-slate-300">{index + 1} / {shown.length}</div>}
              </div>
              );
            })}
          </div>
        </div>
        {below && <div className="mt-3 flex items-center gap-3">{below}</div>}
      </div>
    </div>
  );
}
