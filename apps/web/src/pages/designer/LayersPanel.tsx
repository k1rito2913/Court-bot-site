import { useState, type MouseEvent as ReactMouseEvent } from "react";
import { KIND_LABELS, PALETTE_KINDS, isUniqueKind, type LayoutElement, type LayoutKind, type SheetLayout } from "@court/core/sheet-layout";
import { SortHandle, useSortable } from "../../components/Sortable";
import { ICONS, Icon, KIND_ICONS } from "./icons";

export const PALETTE_DRAG_TYPE = "application/x-sheet-element";

const HEAD = "flex items-center gap-2 px-3.5 py-3 text-[.875rem] font-semibold text-ink";

// Левая колонка редактора: слои (верхний в списке лежит поверх остальных) и элементы для добавления.
export function LayersPanel({
  layout,
  selected,
  onSelect,
  onReorder,
  onPatch,
  onMenu,
  onAdd,
}: {
  layout: SheetLayout;
  selected: string | null;
  onSelect: (id: string) => void;
  // Новый порядок слоёв сверху вниз.
  onReorder: (ids: string[]) => void;
  onPatch: (id: string, patch: Partial<LayoutElement>) => void;
  onMenu: (event: ReactMouseEvent, id: string) => void;
  onAdd: (kind: LayoutKind) => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const byId = new Map(layout.elements.map((el) => [el.id, el]));
  const sort = useSortable({
    groups: [{ id: "layers", items: layout.elements.map((el) => el.id).reverse() }],
    onReorder: (groups) => onReorder(groups[0]?.items ?? []),
  });
  const order = sort.groups[0]?.items ?? [];

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-rule bg-panel" aria-label="Слои и элементы">
      <h2 className={`${HEAD} border-b border-rule`}>
        <span className="text-muted">
          <Icon d={ICONS.layers} />
        </span>
        Слои
      </h2>
      <ul className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto py-1.5" aria-label="Слои">
        {order.map((id) => {
          const el = byId.get(id);
          if (!el) return null;
          const active = selected === id;
          return (
            <li
              key={id}
              {...sort.itemProps(id)}
              className={`mx-1.5 flex h-8 shrink-0 cursor-default items-center gap-1 rounded-[7px] pl-0.5 pr-1 text-[.8125rem] transition-colors ${
                active ? "bg-elevated text-ink" : "text-muted hover:bg-inset hover:text-ink"
              }`}
              aria-current={active || undefined}
              onClick={() => onSelect(id)}
              onContextMenu={(e) => onMenu(e, id)}
            >
              <SortHandle {...sort.handleProps(id)} />
              {renaming === id ? (
                <input
                  autoFocus
                  className="h-6! min-w-0 flex-1 rounded-[5px]! px-1.5! py-0! text-[.8125rem]!"
                  aria-label="Название слоя"
                  defaultValue={el.name}
                  maxLength={80}
                  onFocus={(e) => e.currentTarget.select()}
                  onClick={(e) => e.stopPropagation()}
                  onBlur={(e) => {
                    const name = e.currentTarget.value.replace(/\s+/g, " ").trim();
                    if (name && name !== el.name) onPatch(id, { name });
                    setRenaming(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") setRenaming(null);
                  }}
                />
              ) : (
                <span className={`min-w-0 flex-1 truncate ${el.hidden ? "text-faint" : ""}`} title="Двойной щелчок — переименовать" onDoubleClick={() => setRenaming(id)}>
                  {el.name}
                </span>
              )}
              <button
                type="button"
                className={`btn-icon size-6 ${el.locked ? "text-ink" : ""}`}
                aria-pressed={el.locked}
                aria-label={el.locked ? `Разблокировать «${el.name}»` : `Заблокировать «${el.name}»`}
                title={el.locked ? "Разблокировать" : "Заблокировать"}
                onClick={(e) => {
                  e.stopPropagation();
                  onPatch(id, { locked: !el.locked });
                }}
              >
                <Icon d={el.locked ? ICONS.lock : ICONS.unlock} size={13} />
              </button>
              <button
                type="button"
                className={`btn-icon size-6 ${el.hidden ? "text-faint" : ""}`}
                aria-pressed={el.hidden}
                aria-label={el.hidden ? `Показать «${el.name}»` : `Скрыть «${el.name}»`}
                title={el.hidden ? "Показать" : "Скрыть"}
                onClick={(e) => {
                  e.stopPropagation();
                  onPatch(id, { hidden: !el.hidden });
                }}
              >
                <Icon d={el.hidden ? ICONS.hide : ICONS.show} size={13} />
              </button>
            </li>
          );
        })}
      </ul>

      <div className="flex max-h-[55%] shrink-0 flex-col border-t border-rule">
        <h2 className={`${HEAD} shrink-0 pb-0.5`}>
          <span className="text-muted">
            <Icon d={ICONS.plus} />
          </span>
          Элементы
        </h2>
        <p className="shrink-0 px-3.5 pb-2 text-[.75rem] text-faint">Перетащите на лист или нажмите</p>
        <div className="min-h-0 overflow-y-auto">
          {PALETTE_KINDS.map((kind) => {
            // Текст документа на листе один: второй добавить нельзя, пока не удалён первый.
            const taken = isUniqueKind(kind) && layout.elements.some((el) => el.kind === kind);
            return (
              <button
                key={kind}
                type="button"
                draggable={!taken}
                disabled={taken}
                title={taken ? "Уже есть на листе" : undefined}
                className="flex h-9 w-full cursor-pointer items-center gap-2.5 border-t border-rule px-3.5 text-left text-[.8125rem] text-muted transition-colors hover:bg-inset hover:text-ink disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent disabled:hover:text-muted"
                onClick={() => onAdd(kind)}
                onDragStart={(e) => {
                  e.dataTransfer.setData(PALETTE_DRAG_TYPE, kind);
                  e.dataTransfer.effectAllowed = "copy";
                }}
              >
                <Icon d={KIND_ICONS[kind]} />
                {KIND_LABELS[kind]}
              </button>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
