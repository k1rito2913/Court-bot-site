"use client";

import type { ReactNode } from "react";
import { useRichTextEditor } from "../use-rich-text-editor";

// Редактор раздела.
type Props = { value: string; onChange: (html: string) => void; disabled?: boolean; placeholder?: string; label?: string };

const Icon = ({ d }: { d: string }) => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

const Divider = () => <span className="mx-1 h-[18px] w-px bg-rule" />;

export function RichTextEditor({ value, onChange, disabled, placeholder, label }: Props) {
  const { ref, active, exec, toggleHighlight, fieldProps } = useRichTextEditor({ value, onChange, disabled });

  const button = (key: string, name: string, onClick: () => void, content: ReactNode) => (
    <button
      key={key}
      type="button"
      title={name}
      aria-label={name}
      aria-pressed={Boolean(active[key])}
      disabled={disabled}
      className="tool-btn"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {content}
    </button>
  );

  return (
    <div className={`rich-text-box ${disabled ? "opacity-70" : ""}`}>
      <div className="rich-text-toolbar" role="toolbar" aria-label="Форматирование текста">
        <div className="flex items-center gap-[2px]">
          {button("bold", "Жирный", () => exec("bold"), <b>B</b>)}
          {button("italic", "Курсив", () => exec("italic"), <i>I</i>)}
          {button("underline", "Подчёркнутый", () => exec("underline"), <u>U</u>)}
          {button("highlight", "Выделение", toggleHighlight, <Icon d="m9 11-6 6v3h9l3-3M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />)}
        </div>
        <Divider />
        <div className="flex items-center gap-[2px]">
          {button("insertUnorderedList", "Маркированный список", () => exec("insertUnorderedList"), <Icon d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />)}
          {button("insertOrderedList", "Нумерованный список", () => exec("insertOrderedList"), <Icon d="M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1" />)}
        </div>
        <Divider />
        <div className="flex items-center gap-[2px]">
          {button("justifyLeft", "По левому краю", () => exec("justifyLeft"), <Icon d="M21 6H3M15 12H3M17 18H3" />)}
          {button("justifyCenter", "По центру", () => exec("justifyCenter"), <Icon d="M21 6H3M17 12H7M19 18H5" />)}
          {button("justifyRight", "По правому краю", () => exec("justifyRight"), <Icon d="M21 6H3M21 12H9M21 18H7" />)}
          {button("justifyFull", "По ширине", () => exec("justifyFull"), <Icon d="M3 6h18M3 12h18M3 18h18" />)}
        </div>
      </div>
      <div
        ref={ref}
        className="rich-text"
        contentEditable={!disabled}
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={label || placeholder || "Текст"}
        aria-disabled={disabled || undefined}
        data-placeholder={placeholder || undefined}
        {...fieldProps}
      />
    </div>
  );
}
