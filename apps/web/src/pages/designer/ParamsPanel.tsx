import { useRef, useState, type ReactNode } from "react";
import {
  FONT_WEIGHTS,
  LAYOUT_FONTS,
  MAX_IMAGE_LENGTH,
  SECTION_KEYS,
  SHEET_W,
  TEXT_AREA,
  EMBLEM_SRC,
  isBoxKind,
  isStyledKind,
  isTextKind,
  type BlockStyle,
  type PartStyle,
  type LayoutAlign,
  type LayoutCase,
  type LayoutDirection,
  type LayoutElement,
  type LayoutFont,
  type LayoutPages,
  type LayoutValign,
  type LayoutWrap,
  type Sides,
  type TypeStyle,
} from "@court/core/sheet-layout";
import { Checkbox, MenuSelect } from "../../components/ui";
import { ICONS, Icon } from "./icons";

type Option<T extends string> = { value: T; label: string };

const FONTS: Option<LayoutFont>[] = LAYOUT_FONTS.map((font) => ({ value: font, label: font }));
const WEIGHTS: Option<string>[] = FONT_WEIGHTS.map((w) => ({ value: String(w.value), label: w.label }));
const ALIGNS: Option<LayoutAlign>[] = [
  { value: "left", label: "По левому краю" },
  { value: "center", label: "По центру" },
  { value: "right", label: "По правому краю" },
  { value: "justify", label: "По ширине" },
];
const CASES: Option<LayoutCase>[] = [
  { value: "none", label: "Стандартное" },
  { value: "upper", label: "Верхний регистр" },
  { value: "lower", label: "Нижний регистр" },
  { value: "capitalize", label: "С заглавной" },
];
const WRAPS: Option<LayoutWrap>[] = [
  { value: "wrap", label: "Стандартный" },
  { value: "balance", label: "Сбалансированный" },
  { value: "pretty", label: "Аккуратный" },
  { value: "nowrap", label: "Без переноса" },
];
const DIRECTIONS: Option<LayoutDirection>[] = [
  { value: "column", label: "Вертикальное" },
  { value: "row", label: "Горизонтальное" },
];
const VALIGNS: Option<LayoutValign>[] = [
  { value: "top", label: "К началу" },
  { value: "middle", label: "К центру" },
  { value: "bottom", label: "К концу" },
  { value: "between", label: "По краям" },
];
const HALIGNS: Option<LayoutAlign>[] = [
  { value: "left", label: "К началу" },
  { value: "center", label: "По центру" },
  { value: "right", label: "К концу" },
  { value: "justify", label: "По краям" },
];
const PAGES: Option<LayoutPages>[] = [
  { value: "first", label: "Первая" },
  { value: "last", label: "Последняя" },
  { value: "all", label: "Все" },
];
const SECTION_LABELS: Record<(typeof SECTION_KEYS)[number], string> = { установил: "Установил", постановил: "Постановил", решил: "Решил", определил: "Определил" };
const SIDE_LABELS = ["Сверху", "Справа", "Снизу", "Слева"];

// Картинка для шаблона: уменьшается до разумного размера и хранится прямо в шаблоне.
export async function readImage(file: File): Promise<{ src: string; ratio: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Не удалось прочитать изображение"));
      image.src = url;
    });
    let side = 1200;
    for (let attempt = 0; attempt < 5; attempt++) {
      const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Не удалось подготовить изображение");
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      for (const [type, quality] of [["image/png", undefined], ["image/webp", 0.9]] as const) {
        const src = canvas.toDataURL(type, quality);
        if (src.startsWith(`data:${type}`) && src.length <= MAX_IMAGE_LENGTH) return { src, ratio: img.naturalHeight / img.naturalWidth };
      }
      side = Math.round(side * 0.7);
    }
    throw new Error("Изображение слишком большое — выберите файл поменьше");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function NumField({
  label,
  value,
  onChange,
  min,
  max,
  digits = 1,
  presets,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  digits?: number;
  presets?: { label: string; value: number }[];
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const k = 10 ** digits;
  return (
    <div className="min-w-0">
      <label className="block">
        <span className="label truncate">{label}</span>
        <input
          type="number"
          className="field field-compact tabular-nums"
          value={draft ?? String(Math.round(value * k) / k)}
          min={min}
          max={max}
          step={1 / k}
          onChange={(e) => {
            setDraft(e.target.value);
            const n = Number(e.target.value);
            if (e.target.value.trim() === "" || !Number.isFinite(n)) return;
            onChange(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n)));
          }}
          onBlur={() => setDraft(null)}
        />
      </label>
      {presets && (
        <div className="mt-1 flex justify-between gap-1 px-0.5">
          {presets.map((preset) => (
            <button key={preset.label} type="button" className="cursor-pointer text-[.7rem] text-faint transition-colors hover:text-ink" onClick={() => onChange(preset.value)}>
              {preset.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Option<T>[]; onChange: (value: T) => void }) {
  return (
    <div className="min-w-0">
      <span className="label truncate">{label}</span>
      <MenuSelect value={value} options={options} onChange={onChange} label={label} className="field field-compact flex w-full cursor-pointer items-center justify-between gap-1.5 pr-2 text-left">
        <span className="truncate">{options.find((option) => option.value === value)?.label ?? ""}</span>
        <svg className="shrink-0 text-muted" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </MenuSelect>
    </div>
  );
}

function ColorInput({ label, value, onChange, onClear }: { label: string; value: string; onChange: (value: string) => void; onClear?: () => void }) {
  return (
    <div>
      <span className="label">{label}</span>
      <div className="flex items-center gap-1.5">
        <div className="color-field-hex min-w-0 flex-1">
          <span className="color-field-sample" style={{ backgroundColor: value || "transparent" }}>
            <input type="color" aria-label={label} className="color-field-picker" value={value || "#ffffff"} onChange={(e) => onChange(e.target.value.toLowerCase())} />
          </span>
          <span className="truncate pl-1 pr-2.5 font-mono text-[.8125rem] uppercase text-muted">{value || "нет"}</span>
        </div>
        {onClear && value && (
          <button type="button" className="btn-icon" aria-label={`Убрать: ${label.toLowerCase()}`} title="Убрать" onClick={onClear}>
            ✕
          </button>
        )}
      </div>
    </div>
  );
}

function SidesField({ label, value, onChange }: { label: string; value: Sides; onChange: (value: Sides) => void }) {
  return (
    <div role="group" aria-label={label}>
      <span className="label">{label}</span>
      <div className="grid grid-cols-4 gap-1.5">
        {SIDE_LABELS.map((side, index) => (
          <label key={side} className="block min-w-0">
            <span className="mb-1 block truncate text-[.7rem] text-faint">{side}</span>
            <input
              type="number"
              className="field field-compact px-1.5! tabular-nums"
              aria-label={`${label}: ${side.toLowerCase()}`}
              min={0}
              max={500}
              value={value[index]}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (!Number.isFinite(n)) return;
                const next = [...value] as Sides;
                next[index] = Math.min(500, Math.max(0, n));
                onChange(next);
              }}
            />
          </label>
        ))}
      </div>
    </div>
  );
}

function Section({ icon, title, children }: { icon?: string; title?: string; children: ReactNode }) {
  return (
    <section className="grid gap-3 border-t border-rule px-3.5 py-3.5 first:border-t-0">
      {title && (
        <h3 className="flex items-center gap-2 text-[.8125rem] font-medium text-muted">
          {icon && <Icon d={icon} size={14} />}
          {title}
        </h3>
      )}
      {children}
    </section>
  );
}

const Pair = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-2 gap-2">{children}</div>;

// Шрифт, тип, выравнивание, написание, размер, межбуквенное расстояние, высота строки и цвет.
function TypeFields({ style, onPatch, alignOptions = ALIGNS }: { style: TypeStyle; onPatch: (patch: Partial<TypeStyle>) => void; alignOptions?: Option<LayoutAlign>[] }) {
  return (
    <>
      <Pair>
        <Select label="Шрифт" value={style.font} options={FONTS} onChange={(font) => onPatch({ font })} />
        <Select label="Тип" value={String(style.weight)} options={WEIGHTS} onChange={(weight) => onPatch({ weight: Number(weight) })} />
      </Pair>
      <Pair>
        <Select label="Выравнивание" value={style.align} options={alignOptions} onChange={(align) => onPatch({ align })} />
        <Select label="Написание" value={style.textCase} options={CASES} onChange={(textCase) => onPatch({ textCase })} />
      </Pair>
      <Pair>
        <NumField
          label="Размер"
          value={style.fontSize}
          min={4}
          max={200}
          onChange={(fontSize) => onPatch({ fontSize })}
          presets={[14, 16, 18].map((value) => ({ label: `${value}px`, value }))}
        />
        <NumField
          label="Межбуквенное"
          value={style.tracking}
          min={-0.2}
          max={2}
          digits={3}
          onChange={(tracking) => onPatch({ tracking })}
          presets={[0, 0.025, 0.05].map((value) => ({ label: `${value}em`, value }))}
        />
      </Pair>
    </>
  );
}

function BlockFields({ style, onChange }: { style: BlockStyle; onChange: (style: BlockStyle) => void }) {
  const patch = (part: Partial<BlockStyle>) => onChange({ ...style, ...part });
  return (
    <>
      <TypeFields style={style} onPatch={patch} />
      <Pair>
        <NumField label="Ширина, %" value={style.width} min={10} max={100} digits={0} onChange={(width) => patch({ width })} presets={[50, 75, 100].map((value) => ({ label: `${value}%`, value }))} />
        <NumField
          label="Высота строки"
          value={style.lineHeight}
          min={0.8}
          max={4}
          digits={2}
          onChange={(lineHeight) => patch({ lineHeight })}
          presets={[1, 1.2, 1.5].map((value) => ({ label: value.toFixed(1), value }))}
        />
      </Pair>
      <ColorInput label="Цвет" value={style.color} onChange={(color) => patch({ color })} />
      <SidesField label="Внешние отступы" value={style.margin} onChange={(margin) => patch({ margin })} />
    </>
  );
}

// Часть блока подписей: имя, должность или подпись.
function PartFields({ part, onChange }: { part: PartStyle; onChange: (part: PartStyle) => void }) {
  const patch = (change: Partial<PartStyle>) => onChange({ ...part, ...change });
  return (
    <>
      <Checkbox checked={part.show} onChange={(show) => patch({ show })} label="Показывать" />
      {part.show && (
        <>
          <TypeFields style={part} onPatch={patch} />
          <Pair>
            <NumField
              label="Высота строки"
              value={part.lineHeight}
              min={0.8}
              max={4}
              digits={2}
              onChange={(lineHeight) => patch({ lineHeight })}
              presets={[1, 1.2, 1.5].map((value) => ({ label: value.toFixed(1), value }))}
            />
            <ColorInput label="Цвет" value={part.color} onChange={(color) => patch({ color })} />
          </Pair>
          <SidesField label="Отступы" value={part.margin} onChange={(margin) => patch({ margin })} />
        </>
      )}
    </>
  );
}

// Правая колонка редактора: параметры выбранного элемента.
export function ParamsPanel({
  element,
  stack,
  court,
  courts,
  onCourt,
  onPatch,
  onRestack,
  onDelete,
  onImage,
  onDeleteDesign,
}: {
  element: LayoutElement | null;
  // Где элемент лежит среди слоёв.
  stack: "front" | "back" | "middle";
  // Суд шаблона: чья печать ставится и кому из судей шаблон доступен.
  court: string;
  courts: Option<string>[];
  onCourt: (court: string) => void;
  onPatch: (patch: Partial<LayoutElement>) => void;
  onRestack: (front: boolean) => void;
  onDelete: () => void;
  onImage: (file: File) => void;
  onDeleteDesign: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const el = element;
  const stackOptions: Option<"front" | "back" | "middle">[] = [
    { value: "front", label: "На переднем плане" },
    ...(stack === "middle" ? [{ value: "middle" as const, label: "Между слоями" }] : []),
    { value: "back", label: "На фоне" },
  ];

  return (
    <aside className="flex w-72 shrink-0 flex-col border-l border-rule bg-panel" aria-label="Параметры">
      <h2 className="flex shrink-0 items-center gap-2 border-b border-rule px-3.5 py-3 text-[.875rem] font-semibold text-ink">
        <span className="text-muted">
          <Icon d={ICONS.params} />
        </span>
        Параметры
      </h2>

      {!el ? (
        <div className="flex min-h-0 flex-1 flex-col px-3.5 py-4 text-[.8125rem]">
          <p className="text-center text-muted">Выберите элемент на листе или в слоях, чтобы изменить его</p>
          <div className="mt-auto grid gap-3 border-t border-rule pt-3">
            <div>
              <Select label="Суд" value={court} options={courts} onChange={onCourt} />
              <p className="mt-1.5 text-[.75rem] text-faint">Определяет печать суда и то, кому из судей шаблон доступен.</p>
            </div>
            <button type="button" className="btn-text -mr-2 justify-self-end hover:text-danger" onClick={onDeleteDesign}>
              <Icon d={ICONS.trash} size={12} />
              Удалить шаблон
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto text-[.8125rem]">
            <Section>
              <div className="truncate font-semibold text-ink">{el.name}</div>
              <Pair>
                <NumField label="Ширина" value={el.w} min={4} onChange={(w) => onPatch({ w })} presets={[{ label: "50%", value: (isTextKind(el.kind) ? TEXT_AREA.w : SHEET_W) / 2 }, { label: "100%", value: isTextKind(el.kind) ? TEXT_AREA.w : SHEET_W }]} />
                <NumField label="Высота" value={el.h} min={1} onChange={(h) => onPatch({ h })} />
                <NumField label="X" value={el.x} onChange={(x) => onPatch({ x })} />
                <NumField label="Y" value={el.y} onChange={(y) => onPatch({ y })} />
              </Pair>
            </Section>

            {el.kind === "image" && (
              <Section icon={ICONS.image} title="Изображение">
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) onImage(file);
                  }}
                />
                <div className="flex items-center gap-1.5">
                  <button type="button" className="btn btn-secondary btn-compact min-w-0 flex-1" onClick={() => fileRef.current?.click()}>
                    {el.src ? "Заменить изображение" : "Выбрать изображение"}
                  </button>
                  {el.src && (
                    <button type="button" className="btn-icon" aria-label="Убрать изображение" title="Убрать изображение" onClick={() => onPatch({ src: "" })}>
                      ✕
                    </button>
                  )}
                </div>
                {el.src !== EMBLEM_SRC && (
                  <button type="button" className="btn-text -ml-2 justify-self-start" onClick={() => onPatch({ src: EMBLEM_SRC, w: 80, h: 80 })}>
                    Поставить герб суда
                  </button>
                )}
              </Section>
            )}

            {el.kind === "spacer" && (
              <Section icon={ICONS.spacing} title="Отступ">
                <Pair>
                  <Select
                    label="Направление"
                    value={el.direction}
                    options={DIRECTIONS}
                    onChange={(direction) => onPatch({ direction, w: el.h, h: el.w })}
                  />
                  <NumField
                    label="Размер"
                    value={el.direction === "column" ? el.h : el.w}
                    min={4}
                    digits={0}
                    onChange={(size) => onPatch(el.direction === "column" ? { h: size } : { w: size })}
                  />
                </Pair>
                <p className="text-[.75rem] text-faint">На листе отступ не виден: он держит место, куда не заходит текст документа.</p>
              </Section>
            )}

            <Section icon={ICONS.display} title="Отображение">
              <Pair>
                <NumField label="Поворот, °" value={el.rotation} min={-360} max={360} onChange={(rotation) => onPatch({ rotation })} />
                <NumField label="Непрозрачность" value={el.opacity * 100} min={0} max={100} digits={0} onChange={(opacity) => onPatch({ opacity: opacity / 100 })} />
              </Pair>
              <Select label="Положение" value={stack} options={stackOptions} onChange={(value) => value !== "middle" && onRestack(value === "front")} />
            </Section>

            {isStyledKind(el.kind) && (
              <Section icon={ICONS.text} title="Текст">
                {el.kind === "text" && (
                  <label className="block">
                    <span className="label">Содержимое</span>
                    <textarea className="field text-[.8125rem]! leading-snug" value={el.text} maxLength={2000} onChange={(e) => onPatch({ text: e.target.value })} />
                  </label>
                )}
                <TypeFields style={el} onPatch={onPatch} />
                {el.kind !== "signature" && (
                  <Pair>
                    <NumField
                      label="Высота строки"
                      value={el.lineHeight}
                      min={0.8}
                      max={4}
                      digits={2}
                      onChange={(lineHeight) => onPatch({ lineHeight })}
                      presets={[1, 1.2, 1.5].map((value) => ({ label: value.toFixed(1), value }))}
                    />
                    <Select label="Перенос строк" value={el.wrap} options={WRAPS} onChange={(wrap) => onPatch({ wrap })} />
                  </Pair>
                )}
                <ColorInput label="Цвет" value={el.color} onChange={(color) => onPatch({ color })} />
              </Section>
            )}

            {((isStyledKind(el.kind) && el.kind !== "signature") || el.kind === "signers") && (
              <Section icon={ICONS.alignCenter} title="Выравнивание">
                {el.kind === "signers" && <Select label="Направление" value={el.direction} options={DIRECTIONS} onChange={(direction) => onPatch({ direction })} />}
                <Select
                  label="Вертикальное выравнивание"
                  value={el.valign}
                  options={el.kind === "signers" ? VALIGNS : VALIGNS.filter((option) => option.value !== "between")}
                  onChange={(valign) => onPatch({ valign })}
                />
                {el.kind === "signers" && el.direction === "row" && <Select label="Горизонтальное выравнивание" value={el.align} options={HALIGNS} onChange={(align) => onPatch({ align })} />}
              </Section>
            )}

            {el.kind === "signers" && (
              <>
                <Section icon={ICONS.text} title="Имя">
                  <PartFields part={el.signerName} onChange={(signerName) => onPatch({ signerName })} />
                </Section>
                <Section icon={ICONS.text} title="Должность">
                  <PartFields part={el.signerPosition} onChange={(signerPosition) => onPatch({ signerPosition })} />
                </Section>
                <Section icon={ICONS.signature} title="Подпись">
                  <PartFields part={el.signerSignature} onChange={(signerSignature) => onPatch({ signerSignature })} />
                </Section>
              </>
            )}

            {el.kind === "body" && (
              <>
                <Section icon={ICONS.heading} title="Названия секций">
                  <BlockFields style={el.heading} onChange={(heading) => onPatch({ heading })} />
                </Section>
                <Section icon={ICONS.alignJustify} title="Содержимое">
                  <BlockFields style={el.content} onChange={(content) => onPatch({ content })} />
                </Section>
                <Section icon={ICONS.paragraph} title="Свои названия секций">
                  {SECTION_KEYS.map((key) => (
                    <label key={key} className="block">
                      <span className="label">{SECTION_LABELS[key]}</span>
                      <input
                        className="field field-compact"
                        value={el.sectionTitles[key]}
                        placeholder={`${key}:`}
                        maxLength={80}
                        onChange={(e) => onPatch({ sectionTitles: { ...el.sectionTitles, [key]: e.target.value } })}
                      />
                    </label>
                  ))}
                </Section>
              </>
            )}

            {el.kind !== "spacer" && (
              <Section icon={ICONS.spacing} title="Расположение">
                {(el.kind === "signers" || el.kind === "body") && (
                  <NumField label="Расстояние между элементами" value={el.gap} min={0} max={500} digits={0} onChange={(gap) => onPatch({ gap })} />
                )}
                <SidesField label="Внешние отступы" value={el.margin} onChange={(margin) => onPatch({ margin })} />
                {isBoxKind(el.kind) && el.kind !== "shape" && <SidesField label="Внутренние отступы" value={el.padding} onChange={(padding) => onPatch({ padding })} />}
              </Section>
            )}

            {isBoxKind(el.kind) && (
              <Section icon={ICONS.look} title="Внешний вид">
                {el.kind === "shape" ? (
                  <>
                    <Select
                      label="Вид"
                      value={el.shape}
                      options={[
                        { value: "rect", label: "Прямоугольник" },
                        { value: "ellipse", label: "Эллипс" },
                      ]}
                      onChange={(shape) => onPatch({ shape })}
                    />
                    <ColorInput label="Заливка" value={el.fill} onChange={(fill) => onPatch({ fill })} />
                  </>
                ) : (
                  <ColorInput label="Фон" value={el.bg} onChange={(bg) => onPatch({ bg })} onClear={() => onPatch({ bg: "" })} />
                )}
              </Section>
            )}

            {isBoxKind(el.kind) && (
              <Section icon={ICONS.border} title="Обводка">
                <Checkbox checked={el.border} onChange={(border) => onPatch({ border })} label="Включить обводку" />
                {el.border && (
                  <Pair>
                    <ColorInput label="Цвет" value={el.borderColor} onChange={(borderColor) => onPatch({ borderColor })} />
                    <NumField label="Толщина" value={el.borderWidth} min={0.5} max={40} onChange={(borderWidth) => onPatch({ borderWidth })} />
                  </Pair>
                )}
              </Section>
            )}
          </div>

          {/* «Показывать на страницах» и всё, что ниже, прижато к самому низу панели. */}
          <div className="grid shrink-0 gap-3 border-t border-rule px-3.5 py-3.5 text-[.8125rem]">
            {el.kind !== "body" && (
              <div role="group" aria-label="Показывать на страницах">
                <span className="label">Показывать на страницах</span>
                <div className="segmented flex w-full">
                  {PAGES.map((pages) => (
                    <button key={pages.value} type="button" className="segmented-option flex-1" aria-pressed={el.pages === pages.value} onClick={() => onPatch({ pages: pages.value })}>
                      {pages.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {isTextKind(el.kind) && <Checkbox checked={el.overflow} onChange={(overflow) => onPatch({ overflow })} label="Может выходить за поля документа" />}
            <div className="flex justify-end">
              <button type="button" className="btn-text -mr-2 hover:text-danger" onClick={onDelete}>
                <Icon d={ICONS.trash} size={12} />
                Удалить элемент
              </button>
            </div>
          </div>
        </>
      )}
    </aside>
  );
}
