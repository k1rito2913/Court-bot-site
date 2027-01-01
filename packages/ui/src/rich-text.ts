import DOMPurify from "dompurify";
import { RICH_TEXT_ATTRS, RICH_TEXT_TAGS, allowedStyleRules, cleanStyleAttribute, isAllowedListStart } from "@court/core/rich-text";

let hooked = false;

function install() {
  if (hooked) return;
  hooked = true;
  DOMPurify.addHook("uponSanitizeAttribute", (node, data) => {
    if (data.attrName === "style") {
      data.attrValue = cleanStyleAttribute(data.attrValue);
      if (!data.attrValue) data.keepAttr = false;
    } else if (data.attrName === "start") {
      if (node.nodeName !== "OL" || !isAllowedListStart(data.attrValue)) data.keepAttr = false;
    }
  });
}

// Очистка HTML.
export function sanitizeHtml(html: string): string {
  if (typeof window === "undefined") return "";
  install();
  return DOMPurify.sanitize(String(html ?? ""), { ALLOWED_TAGS: RICH_TEXT_TAGS, ALLOWED_ATTR: RICH_TEXT_ATTRS, KEEP_CONTENT: true });
}

// Стили через CSSOM из-за CSP.
export function applyInlineStyles(root: ParentNode | null | undefined) {
  if (!root) return;
  root.querySelectorAll<HTMLElement>("[style]").forEach((el) => {
    const rules = allowedStyleRules(el.getAttribute("style") ?? "");
    if (rules.length && el.style.length === rules.length && rules.every(([prop]) => el.style.getPropertyValue(prop) !== "")) return;
    for (const [prop, value] of rules) el.style.setProperty(prop, value);
    if (!el.style.length) el.removeAttribute("style");
  });
}

export const HIGHLIGHT = "#d98b0d33";
export const HIGHLIGHT_RGB = "rgb(217, 139, 13 / 20%)";

export const isTransparent = (color: string) =>
  ["transparent", "initial", "inherit", "unset", "revert", "revert-layer", "none"].includes(color) ||
  /^rgba\([^)]*,\s*0(\.0+)?\)$/.test(color);

export function normalizeHighlights(root: HTMLElement) {
  applyInlineStyles(root);
  root.querySelectorAll<HTMLElement>("[style]").forEach((el) => {
    const bg = el.style.backgroundColor;
    if (bg) {
      if (isTransparent(bg)) el.style.removeProperty("background-color");
      else if (bg !== HIGHLIGHT_RGB) el.style.backgroundColor = HIGHLIGHT_RGB;
    }
    if (!el.style.length) el.removeAttribute("style");
  });
  root.querySelectorAll("span").forEach((span) => {
    if (span.attributes.length === 0) span.replaceWith(...Array.from(span.childNodes));
  });
}

function anchorElement(): HTMLElement | null {
  const node = window.getSelection()?.anchorNode ?? null;
  return node instanceof HTMLElement ? node : (node?.parentElement ?? null);
}

export function selectionHighlighted(root: HTMLElement | null) {
  let el = anchorElement();
  while (el && root && el !== root && root.contains(el)) {
    if (el.tagName === "MARK") return true;
    const bg = el.style.backgroundColor;
    if (bg && !isTransparent(bg)) return true;
    el = el.parentElement;
  }
  return false;
}

export function unwrapMarks(root: HTMLElement) {
  const selection = window.getSelection();
  const range = selection && selection.rangeCount ? selection.getRangeAt(0) : null;
  root.querySelectorAll("mark").forEach((mark) => {
    if (!range || range.intersectsNode(mark)) mark.replaceWith(...Array.from(mark.childNodes));
  });
}

export type AlignCommand = "justifyLeft" | "justifyCenter" | "justifyRight" | "justifyFull";
export const ALIGN_COMMANDS: readonly AlignCommand[] = ["justifyLeft", "justifyCenter", "justifyRight", "justifyFull"];

export function alignCommand(textAlign: string): AlignCommand | null {
  if (textAlign === "left" || textAlign === "start") return "justifyLeft";
  if (textAlign === "center") return "justifyCenter";
  if (textAlign === "right" || textAlign === "end") return "justifyRight";
  if (textAlign === "justify") return "justifyFull";
  return null;
}

export function explicitAlign(root: HTMLElement | null): AlignCommand | null {
  let el = anchorElement();
  while (el && root && el !== root && root.contains(el)) {
    const command = alignCommand(el.style.textAlign);
    if (command) return command;
    el = el.parentElement;
  }
  return null;
}

export const pastedText = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t ]+$/, ""))
    .filter((line) => line.trim())
    .join("\n");

export function caretOutsideBlock(root: HTMLElement | null) {
  const node = window.getSelection()?.anchorNode ?? null;
  if (!root || !node || !root.contains(node)) return false;
  let el: HTMLElement | null = node instanceof HTMLElement ? node : node.parentElement;
  while (el && el !== root) {
    if (/^(P|DIV|LI|UL|OL)$/.test(el.tagName)) return false;
    el = el.parentElement;
  }
  return true;
}
