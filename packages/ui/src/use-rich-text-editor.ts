import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { ALIGN_COMMANDS, HIGHLIGHT, caretOutsideBlock, explicitAlign, normalizeHighlights, pastedText, sanitizeHtml, selectionHighlighted, unwrapMarks } from "./rich-text";

// Логика редактора.
export type RichTextEditorOptions = { value: string; onChange: (html: string) => void; disabled?: boolean };

const STATES = ["bold", "italic", "underline", "insertUnorderedList", "insertOrderedList"] as const;

// При копировании фото браузер может одновременно передать файл, HTML и адрес картинки.
function containsImageOrFiles(transfer: DataTransfer): boolean {
  return (
    transfer.files.length > 0 ||
    transfer.types.includes("Files") ||
    /<(?:img|picture|svg)\b|data:image\//i.test(transfer.getData("text/html")) ||
    /data:image\//i.test(transfer.getData("text/plain"))
  );
}

type TextFieldTransferEvent = ClipboardEvent<HTMLElement> | DragEvent<HTMLElement>;

export function protectTextFieldTransfer(event: TextFieldTransferEvent) {
  const target = event.target;
  const isTextInput = target instanceof HTMLInputElement && ["text", "search", "email", "url", "tel", "password"].includes(target.type);
  if (!isTextInput && !(target instanceof HTMLTextAreaElement)) return;

  const transfer = "clipboardData" in event ? event.clipboardData : event.dataTransfer;
  if (containsImageOrFiles(transfer)) event.preventDefault();
}

export function useRichTextEditor({ value, onChange, disabled }: RichTextEditorOptions) {
  const ref = useRef<HTMLDivElement>(null);
  const emitted = useRef<string | null>(null);
  const [active, setActive] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const el = ref.current;
    if (!el || value === emitted.current) return;
    el.innerHTML = sanitizeHtml(value);
    normalizeHighlights(el);
    emitted.current = value;
  }, [value]);

  const emit = useCallback(() => {
    if (ref.current) normalizeHighlights(ref.current);
    const html = ref.current?.innerHTML ?? "";
    emitted.current = html;
    onChange(html === "<br>" ? "" : html);
  }, [onChange]);

  const refresh = useCallback(() => {
    const next: Record<string, boolean> = {};
    for (const cmd of STATES) {
      try {
        next[cmd] = document.queryCommandState(cmd);
      } catch {
        next[cmd] = false;
      }
    }
    const align = explicitAlign(ref.current);
    for (const cmd of ALIGN_COMMANDS) next[cmd] = align === cmd;
    next.highlight = selectionHighlighted(ref.current);
    setActive(next);
  }, []);

  const toggleHighlight = () => {
    const root = ref.current;
    if (disabled || !root) return;
    const on = selectionHighlighted(root);
    root.focus();
    document.execCommand("styleWithCSS", false, "true");
    document.execCommand("hiliteColor", false, on ? "transparent" : HIGHLIGHT);
    if (on) unwrapMarks(root);
    emit();
    refresh();
  };

  const exec = (command: string, arg?: string) => {
    if (disabled) return;
    ref.current?.focus();
    document.execCommand("styleWithCSS", false, "true");
    document.execCommand(command, false, arg);
    emit();
    refresh();
  };

  const fieldProps = {
    onFocus: () => document.execCommand("defaultParagraphSeparator", false, "p"),
    onInput: emit,
    onKeyUp: refresh,
    onMouseUp: refresh,
    onPaste: (e: ClipboardEvent<HTMLDivElement>) => {
      e.preventDefault();
      if (disabled || containsImageOrFiles(e.clipboardData)) return;
      const text = pastedText(e.clipboardData.getData("text/plain"));
      if (!text) return;
      if (caretOutsideBlock(ref.current)) document.execCommand("formatBlock", false, "p");
      document.execCommand("insertText", false, text);
    },
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      if (disabled || containsImageOrFiles(e.dataTransfer)) e.preventDefault();
    },
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      if (disabled || containsImageOrFiles(e.dataTransfer)) e.preventDefault();
    },
  };

  return { ref, active, exec, toggleHighlight, fieldProps };
}
