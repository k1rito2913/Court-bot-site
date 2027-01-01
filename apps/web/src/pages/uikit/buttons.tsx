import { useState } from "react";
import { SortHandle, useSortable } from "../../components/Sortable";
import { Button } from "../../components/ui";
import { Example, Examples, Variant } from "./kit";
import type { KitItem } from "./types";

const PLUS = "M12 5v14M5 12h14";
const CLOSE = "M18 6 6 18M6 6l12 12";
const LEFT = "m15 6-6 6 6 6";

const Icon = ({ d, size = 15 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

const VARIANTS = ["default", "primary", "danger", "ghost"] as const;

function ButtonItem() {
  return (
    <div className="grid gap-8">
      {(["md", "sm"] as const).map((size) => (
        <Example key={size} title={size === "md" ? "Обычная" : "Маленькая — в строках таблиц и карточек"}>
          {VARIANTS.map((variant) => (
            <Variant key={variant} code={`variant="${variant}"${size === "sm" ? ' size="sm"' : ""}`}>
              <Button variant={variant} size={size}>
                Кнопка
              </Button>
            </Variant>
          ))}
        </Example>
      ))}
      <Examples>
        <Example title="Со значком" code="<Button variant='primary'><svg/>…</Button>">
          <Button variant="primary">
            <Icon d={PLUS} />
            Создать
          </Button>
        </Example>
        <Example title="Недоступна" code="<Button disabled />">
          <Button disabled>Кнопка</Button>
          <Button variant="primary" disabled>
            Кнопка
          </Button>
        </Example>
      </Examples>
    </div>
  );
}

const CLASS_VARIANTS = ["btn-primary", "btn-secondary", "btn-danger", "btn-ghost"];

function ButtonClasses() {
  return (
    <div className="grid gap-8">
      {["", "btn-compact"].map((size) => (
        <Example key={size || "base"} title={size ? "Маленькая — в строках списков и таблиц" : "Обычная — на сайте и в панели"}>
          {CLASS_VARIANTS.map((variant) => {
            const cls = ["btn", size, variant].filter(Boolean).join(" ");
            return (
              <Variant key={variant} code={cls}>
                <button type="button" className={cls}>
                  Кнопка
                </button>
              </Variant>
            );
          })}
        </Example>
      ))}
    </div>
  );
}

function IconButtons() {
  return (
    <Examples columns={3}>
      <Example title="Значок без рамки" code="btn-icon">
        <button type="button" className="btn-icon" aria-label="Закрыть">
          <Icon d={CLOSE} />
        </button>
        <button type="button" className="btn-icon" aria-label="Назад" aria-expanded>
          <Icon d={LEFT} />
        </button>
      </Example>
      <Example title="Значок в рамке" code="btn-icon-box size-9">
        <button type="button" className="btn-icon-box size-9" aria-label="Добавить">
          <Icon d={PLUS} />
        </button>
      </Example>
      <Example title="Круглый" code="btn-round">
        <button type="button" className="btn-round" aria-label="Назад">
          <Icon d={LEFT} size={18} />
        </button>
      </Example>
    </Examples>
  );
}

function TextButtons() {
  return (
    <Examples columns={3}>
      <Example title="Текстовая" code="btn-text">
        <button type="button" className="btn-text">
          <Icon d={PLUS} size={13} />
          Действие
        </button>
      </Example>
      <Example title="Кнопка-строка «Добавить»" code="btn-add-row">
        <button type="button" className="btn-add-row max-w-80">
          <Icon d={PLUS} size={14} />
          Добавить
        </button>
      </Example>
      <Example title="Загрузка файла" code="<label class='btn btn-secondary'><input type='file' hidden/></label>">
        <label className="btn btn-secondary cursor-pointer">
          Загрузить файл
          <input type="file" className="hidden" />
        </label>
      </Example>
    </Examples>
  );
}

function DragHandleItem() {
  const [items, setItems] = useState(["Первая строка", "Вторая строка", "Третья строка", "Четвёртая строка"]);
  const sort = useSortable({
    groups: [{ id: "demo", items }],
    onReorder: ([group]) => setItems(group?.items ?? items),
  });
  return (
    <Example code="useSortable + <SortHandle /> — components/Sortable.tsx">
      <div className="flex w-full max-w-[34rem] flex-col gap-1.5">
        {(sort.groups[0]?.items ?? items).map((item) => (
          <div key={item} {...sort.itemProps(item)} className="person-row max-w-none text-ink">
            <SortHandle {...sort.handleProps(item)} />
            {item}
          </div>
        ))}
      </div>
    </Example>
  );
}

export const BUTTONS: KitItem[] = [
  { id: "button", name: "Button", Component: ButtonItem },
  { id: "button-classes", name: "Button classes", Component: ButtonClasses },
  { id: "icon-button", name: "IconButton", Component: IconButtons },
  { id: "text-button", name: "TextButton", Component: TextButtons },
  { id: "drag-handle", name: "SortHandle", Component: DragHandleItem },
];
