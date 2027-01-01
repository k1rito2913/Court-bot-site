import { usePageTitle } from "../api/url-state";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { api, useCases, useDocflowTemplates, useInvalidate, useMembers, useSheetDesigns, type DocflowTemplate, type SheetDesign } from "../api/hooks";
import ServerSheet, { useOpenSheet } from "../components/doc/ServerSheet";
import { freeSectionTitles, insertSection, joinConflict, joinPage, removePage, removeSection, splitPage } from "@court/core/doc-sections";
import { DatePicker, DocumentTitleField, RichTextEditor, SignerPicker, sameName, protectTextFieldTransfer } from "@court/ui";
import {
  STYLE_GROUPS,
  makeId,
  normalizeDocumentStyle,
  normalizeStyleRef,
  parseStyleRef,
  styleCourtTitle,
  styleRef,
  styleShortLabel,
  todayIso,
  type RosterMember,
  type SheetContent,
  type SheetSection,
  type SheetSigner,
} from "../components/doc/sheet";
import { useToast } from "../components/Toast";
import { Button, ConfirmDialog, EmptyState, ErrorState, LoadingState, PageHeader } from "../components/ui";

type StoredContent = Record<string, unknown> & {
  title: string;
  documentCode: string;
  sections: SheetSection[];
  signers: SheetSigner[];
};

function readContent(raw: string, fallbackTitle: string): StoredContent {
  let parsed: Record<string, unknown> = {};
  try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === "object" && !Array.isArray(value)) parsed = value as Record<string, unknown>;
  } catch {
    parsed = {};
  }
  const sections = Array.isArray(parsed.sections)
    ? (parsed.sections as Partial<SheetSection>[]).map((s, i) => ({
        id: typeof s.id === "string" && s.id ? s.id : `s${i + 1}`,
        title: typeof s.title === "string" ? s.title : "",
        html: typeof s.html === "string" ? s.html : "",
        ...(s.newPage ? { newPage: true } : {}),
      }))
    : [];
  const signers = Array.isArray(parsed.signers)
    ? (parsed.signers as Partial<SheetSigner>[]).map((s) => ({ name: typeof s.name === "string" ? s.name : "", position: typeof s.position === "string" ? s.position : "" }))
    : [];
  return {
    ...parsed,
    title: typeof parsed.title === "string" ? parsed.title : fallbackTitle,
    documentCode: typeof parsed.documentCode === "string" ? parsed.documentCode : "",
    sections: sections.length ? sections : [{ id: "s1", title: "", html: "Пример содержимого..." }],
    signers,
  };
}

const toSheet = (content: StoredContent, date: string, caseNumber: string): SheetContent => ({
  title: content.title,
  documentCode: content.documentCode,
  caseNumber,
  date,
  sections: content.sections,
  signers: content.signers,
});

const nameFromTitle = (title: string) => title.replace(/\s+/g, " ").trim().slice(0, 120);

const EMPTY_SHEET: SheetContent = { title: "", documentCode: "", date: "", sections: [], signers: [] };

const TrashIcon = ({ size = 12 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6" />
  </svg>
);

const OpenIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
  </svg>
);

function BackgroundCard({
  serverId,
  style,
  label,
  current,
  note,
  onClick,
  actionLabel,
  openable = false,
  full = false,
  revision,
}: {
  serverId: string;
  style: string;
  label: string;
  current?: boolean;
  note?: string;
  onClick: () => void;
  actionLabel: string;
  // Стрелка в углу: открыть шаблон картинкой в новой вкладке.
  openable?: boolean;
  // Свой шаблон показывается целиком, с образцами названия и подписей; встроенный — только оформление.
  full?: boolean;
  revision?: string;
}) {
  const openSheet = useOpenSheet(serverId);
  const sheet = { content: EMPTY_SHEET, style, placeholders: full, backgroundOnly: !full };
  return (
    <div className={`style-card group/card flex min-h-0 flex-col ${current ? "style-card-active" : ""}`}>
      <button type="button" className="flex min-h-0 w-full cursor-pointer flex-col text-left" onClick={onClick} aria-label={actionLabel} aria-pressed={current}>
        <span className="relative block w-full aspect-[794/1123] overflow-hidden bg-white">
          <span className="absolute inset-0 pointer-events-none" aria-hidden>
            <ServerSheet serverId={serverId} {...sheet} firstPageOnly delay={0} revision={revision} />
          </span>
          <span className="absolute inset-0 bg-[linear-gradient(180deg,transparent_55%,rgba(16,16,15,.8)_100%)]" aria-hidden />
          <span className="absolute left-0 right-0 bottom-3 py-0 px-3 text-center font-semibold text-[#f2f2f0]">{label}</span>
        </span>
        {note && <span className="py-[.55rem] px-3 caption">{note}</span>}
      </button>
      {openable && (
        <button
          type="button"
          className="absolute top-2 right-2 grid place-items-center w-7 h-7 cursor-pointer rounded-md! text-[#3b3b3a] bg-[rgba(255,255,255,.75)] transition-colors hover:text-[#f2f2f0] hover:bg-[rgba(16,16,15,.72)]"
          aria-label={`Открыть «${label}» картинкой в новой вкладке`}
          title="Открыть картинкой в новой вкладке"
          onClick={() => openSheet({ ...sheet, revision })}
        >
          <OpenIcon />
        </button>
      )}
    </div>
  );
}

// Запись оформления для своего шаблона листа.
const designStyle = (design: SheetDesign) => styleRef(normalizeDocumentStyle(design.base), design.seq);

// Карточки своих шаблонов листа: в галерее открывают редактор, в окне выбора — подставляют шаблон в документ.
function DesignCards({
  serverId,
  designs,
  current,
  onPick,
  actionLabel,
  openable = false,
}: {
  serverId: string;
  designs: SheetDesign[];
  current?: string;
  onPick: (design: SheetDesign) => void;
  actionLabel: (design: SheetDesign) => string;
  openable?: boolean;
}) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,230px))] gap-4">
      {designs.map((design) => {
        const style = designStyle(design);
        return (
          <BackgroundCard
            key={design.id}
            serverId={serverId}
            style={style}
            revision={design.updatedAt}
            label={design.name}
            note={current === style ? "Выбран" : styleCourtTitle(design.base)}
            current={current === undefined ? undefined : current === style}
            actionLabel={actionLabel(design)}
            openable={openable}
            full
            onClick={() => onPick(design)}
          />
        );
      })}
    </div>
  );
}

// Окно создания своего шаблона: только название. Шаблон начинается с пустого листа.
function CreateDesign({ serverId, open, onClose }: { serverId: string; open: boolean; onClose: () => void }) {
  const invalidate = useInvalidate(serverId);
  const navigate = useNavigate();
  const { notify } = useToast();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = name.trim().length > 0;

  const create = async () => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      const design = await api.post<SheetDesign>(`/api/servers/${serverId}/docflow/designs`, { name: name.trim() });
      invalidate("sheet-designs");
      navigate(`/templates/${design.seq}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось создать шаблон", "error");
      setBusy(false);
    }
  };

  return (
    <Overlay open={open} title="Новый шаблон" onClose={onClose} narrow>
      <form
        className="grid gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <div className="grid min-w-0 gap-2">
          <label className="form-heading" htmlFor="design-name">
            Название
          </label>
          <input id="design-name" className="field field-form" autoFocus value={name} maxLength={120} placeholder="Постановление с гербовой печатью" onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Отмена</Button>
          <Button type="submit" variant="primary" disabled={!ready || busy}>
            Создать
          </Button>
        </div>
      </form>
    </Overlay>
  );
}

export function TemplatesGallery({ serverId }: { serverId: string }) {
  usePageTitle("Шаблоны");
  const navigate = useNavigate();
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const designs = useSheetDesigns(serverId).data?.items ?? [];

  return (
    <div>
      <PageHeader
        title="Шаблоны"
        description="Собирайте свои шаблоны на базе обычных и настраивайте нужный вид документов под ваши задачи"
        actions={
          <Button variant="primary" onClick={() => setCreating(true)}>
            Создать шаблон
          </Button>
        }
      />
      <div className="flex flex-col gap-8">
        {designs.length > 0 && (
          <section>
            <h2 className="mb-3 font-semibold text-ink">Свои шаблоны</h2>
            <DesignCards serverId={serverId} designs={designs} openable actionLabel={(design) => `Открыть шаблон «${design.name}»`} onPick={(design) => navigate(`/templates/${design.seq}`)} />
          </section>
        )}
        {STYLE_GROUPS.map((group) => (
          <section key={group.title}>
            <h2 className="mb-3 font-semibold text-ink">{group.title}</h2>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,230px))] gap-4">
              {group.styles.map((style) => (
                <BackgroundCard
                  key={style.id}
                  serverId={serverId}
                  style={style.id}
                  label={style.label}
                  actionLabel={`Открыть шаблон «${group.title}, ${style.label.toLowerCase()}»`}
                  openable
                  onClick={() => setOpen(style.id)}
                />
              ))}
            </div>
          </section>
        ))}
      </div>

      <Overlay open={open !== null} title={open ? styleShortLabel(open) : ""}  onClose={() => setOpen(null)} narrow>
        {open && <ServerSheet serverId={serverId} content={EMPTY_SHEET} style={open} backgroundOnly firstPageOnly delay={0} />}
      </Overlay>
      {creating && <CreateDesign serverId={serverId} open onClose={() => setCreating(false)} />}
    </div>
  );
}

// Окно просмотра и выбора шаблона.
export function Overlay({
  open,
  title,
  description,
  onClose,
  children,
  narrow,
}: {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
  narrow?: boolean;
}) {
  const closeRef = useRef(onClose);
  useLayoutEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  if (!open) return null;
  return (
    <div
      className="overlay-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className={`overlay ${narrow ? "overlay-narrow" : ""}`}>
        <header className="overlay-header">
          <h3 className="modal-title">{title}</h3>
          {description && <p className="modal-description">{description}</p>}
          <button type="button" className="btn-icon absolute right-3 top-3 size-8 rounded-md text-[1.25rem] leading-none" onClick={onClose} aria-label="Закрыть">
            ×
          </button>
        </header>
        <div className="overlay-body">{children}</div>
      </div>
    </div>
  );
}

type SaveState = "idle" | "saving" | "saved" | "error";

const WORKBENCH = `wb font-site min-h-dvh bg-canvas text-ink text-[16px] leading-normal`;
const WORKBENCH_HEAD = "flex items-center justify-between gap-4 px-[1.4rem] pb-0.5 pt-3.5";
const WORKBENCH_GRID = "mt-3 flex w-full flex-col gap-2 px-[1.4rem] pb-10 sm:gap-3 md:flex-row md:items-start lg:gap-6";
const GHOST = "btn-text";
const SECTION_NUMBER = "absolute grid h-[1.25rem] w-[1.25rem] place-items-center rounded-full bg-accent-soft text-[0.65rem] font-bold text-accent shadow-[0_0_0_3px_var(--color-canvas)]";
const PAGE_ICON = "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5";
const SAVE_TONE: Record<SaveState, string> = { idle: "text-muted", saved: "text-ok", saving: "text-accent", error: "text-danger" };


const Chevron = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="flex-none opacity-60" aria-hidden>
    <path d="m9 18 6-6-6-6" />
  </svg>
);

export function TemplateEditorPage({ serverId }: { serverId: string }) {
  const { templateId } = useParams<{ templateId: string }>();
  const templates = useDocflowTemplates(serverId);
  const template = templates.data?.find((t) => String(t.seq) === templateId) ?? templates.data?.find((t) => t.id === templateId) ?? null;
  usePageTitle("Документооборот");

  if (templates.isLoading) return <LoadingState label="Открываем документ" />;
  if (templates.error) return <ErrorState error={templates.error} onRetry={() => void templates.refetch()} />;
  if (!template) {
    return (
      <div className={WORKBENCH}>
        <div className={WORKBENCH_HEAD}>
          <Crumbs current="Документ не найден" />
        </div>
        <div className={WORKBENCH_GRID}>
          <EmptyState title="Документ не найден" />
        </div>
      </div>
    );
  }
  if (templateId !== String(template.seq)) return <Navigate to={`/docflow/${template.seq}`} replace />;
  return <TemplateEditor key={template.id} serverId={serverId} template={template} />;
}

export function Crumbs({ current }: { current: string }) {
  return (
    <nav className="breadcrumb" aria-label="Путь">
      <Link to="/docflow">
        Документооборот
      </Link>
      <Chevron />
      <span className="breadcrumb-current">{current}</span>
    </nav>
  );
}

function TemplateEditor({ serverId, template }: { serverId: string; template: DocflowTemplate }) {
  const invalidate = useInvalidate(serverId);
  const { notify } = useToast();
  // Оформление вместе со ссылкой на свой шаблон листа, если документ на нём построен.
  const [style, setStyle] = useState(normalizeStyleRef(template.style));
  const designs = useSheetDesigns(serverId).data?.items ?? [];
  const designRevision = designs.find((d) => d.seq === parseStyleRef(style).design)?.updatedAt;
  const [content, setContent] = useState<StoredContent>(() => readContent(template.content, template.name));
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [picker, setPicker] = useState(false);
  const [removing, setRemoving] = useState<SheetSection | null>(null);
  const [removingPage, setRemovingPage] = useState<number | null>(null);

  const pending = useRef<Record<string, unknown>>({});
  const timer = useRef<number | undefined>(undefined);
  const flush = async () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const patch = pending.current;
    pending.current = {};
    if (!Object.keys(patch).length) return;
    setSaveState("saving");
    try {
      await api.patch(`/api/servers/${serverId}/docflow/templates/${template.id}`, patch);
      setSaveState("saved");
      invalidate("docflow-templates", "docflow");
    } catch (err) {
      setSaveState("error");
      notify(err instanceof Error ? err.message : "Не удалось сохранить документ", "error");
    }
  };
  const flushRef = useRef(flush);
  useLayoutEffect(() => {
    flushRef.current = flush;
  });

  const queue = (patch: Record<string, unknown>, delay = 600) => {
    pending.current = { ...pending.current, ...patch };
    setSaveState("saving");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flushRef.current(), delay);
  };

  useEffect(() => () => void flushRef.current(), []);

  const update = (patch: Partial<StoredContent>) => {
    const next = { ...content, ...patch };
    setContent(next);
    const name = nameFromTitle(next.title);
    queue({ content: JSON.stringify(next), ...(patch.title !== undefined && name ? { name } : {}) });
  };
  const patchSection = (id: string, patch: Partial<SheetSection>) =>
    update({ sections: content.sections.map((s) => (s.id === id ? { ...s, ...patch } : s)) });

  const [sectionMenu, setSectionMenu] = useState<{ top: number; left: number; page: number } | null>(null);
  const sectionListRef = useRef<HTMLDivElement>(null);
  const sectionMenuOpen = sectionMenu !== null;
  useEffect(() => {
    if (!sectionMenuOpen) return;
    const close = () => setSectionMenu(null);
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if ((target instanceof Element && target.closest("[data-section-toggle]")) || sectionListRef.current?.contains(target)) return;
      close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [sectionMenuOpen]);
  const toggleSectionMenu = (page: number, button: HTMLButtonElement) => {
    if (sectionMenu?.page === page) return setSectionMenu(null);
    const rect = button.getBoundingClientRect();
    setSectionMenu({ top: rect.bottom + 6, left: rect.left, page });
  };
  // Секция встаёт на своё место по порядку страницы: преамбула, «Установил», «Постановил», «Решил», «Определил».
  const addSection = (title: string, pageStart: number) => {
    update({ sections: insertSection(content.sections, pageStart, { id: makeId(), title, html: "Пример содержимого..." }) });
    setSectionMenu(null);
  };
  // Страница удаляется вместе со всеми своими секциями.
  const deletePage = (index: number) => update({ sections: removePage(content.sections, index) });
  // Разрыв страницы у секции: поставить — секция и всё после неё уходит на новую страницу;
  // снять — страница присоединяется к предыдущей, если на той нет таких же секций.
  const togglePageBreak = (index: number) => {
    const section = content.sections[index];
    if (!section) return;
    if (!section.newPage) return update({ sections: splitPage(content.sections, index) });
    const clash = joinConflict(content.sections, index);
    if (clash) return notify(`На предыдущей странице уже есть секция «${clash}». Удалите одну из них или оставьте страницу отдельной.`, "error");
    update({ sections: joinPage(content.sections, index) });
  };

  const members = useMembers(serverId, false);
  const roster = useMemo<RosterMember[]>(
    () =>
      (members.data ?? [])
        .map((m) => ({ id: m.memberId, name: (m.displayName || m.forumUsername || m.username || "").trim(), position: m.positions[0]?.name ?? "", honorable: Boolean(m.honorable) }))
        .filter((m) => m.name)
        .sort((a, b) => a.name.localeCompare(b.name, "ru")),
    [members.data],
  );
  const signersList = useMemo<SheetSigner[]>(() => (content.signers.length ? content.signers : [{ name: "", position: "" }]), [content.signers]);
  const editSigner = (index: number, patch: Partial<SheetSigner>) =>
    update({ signers: signersList.map((s, i) => (i === index ? { ...s, ...patch } : s)) });
  const repeatedSigners = new Set(signersList.flatMap((s, i) => (s.name.trim() && signersList.slice(0, i).some((p) => sameName(p.name, s.name)) ? [i] : [])));

  const [date, setDate] = useState(todayIso);
  const [caseNumber, setCaseNumber] = useState("");
  const cases = useCases(serverId, { perPage: 100 }).data?.items ?? [];

  const sheet = useMemo(() => toSheet({ ...content, signers: signersList }, date, caseNumber), [content, signersList, date, caseNumber]);
  const currentName = nameFromTitle(content.title) || template.name;
  const pages: { start: number; sections: SheetSection[] }[] = [];
  content.sections.forEach((section, i) => {
    if (i === 0 || section.newPage) pages.push({ start: i, sections: [section] });
    else pages[pages.length - 1]!.sections.push(section);
  });

  const menuPage = sectionMenu ? pages[sectionMenu.page] : undefined;
  return (
    <div
      className={WORKBENCH}
      onPaste={protectTextFieldTransfer}
      onDragOver={protectTextFieldTransfer}
      onDrop={protectTextFieldTransfer}
    >
      <div className={WORKBENCH_HEAD}>
        <Crumbs current={currentName} />
        <span className={`${SAVE_TONE[saveState]}`}>
          <i aria-hidden />
        </span>
      </div>

      <div className={WORKBENCH_GRID}>
        <section className="wb-form w-full min-w-0 flex-1" aria-label="Документ">
          <div className="mt-7 grid min-w-0 gap-2">
            <span className="form-heading">Обращение</span>
            <div className="relative w-full">
              <select className="field field-form appearance-none bg-none pr-9" aria-label="Обращение" value={caseNumber} onChange={(e) => setCaseNumber(e.target.value)}>
                <option value="">Без обращения</option>
                {cases.map((c) => (
                  <option key={c.id} value={c.title}>
                    {c.title}
                  </option>
                ))}
              </select>
              <svg className="select-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="m6 9 6 6 6-6" />
              </svg>
            </div>
          </div>

          <div className="mt-7 grid min-w-0 gap-2">
            <div className="form-heading">
              Название
            </div>
            <DocumentTitleField id="tpl-title" value={content.title} onChange={(title) => update({ title })} />
          </div>

          <div className="mt-7 grid min-w-0 gap-2">
            <div className="form-heading">
              Код документа
            </div>
            <input id="tpl-code" className="field field-form" value={content.documentCode} placeholder="DC-И-№XXX" onChange={(e) => update({ documentCode: e.target.value })} />
          </div>

          <div className="mt-7 grid min-w-0 gap-2">
            <span className="form-heading">Шаблон</span>
            <div className="relative w-full">
              <button type="button" className="field field-form flex cursor-pointer items-center pr-9 text-left" aria-haspopup="dialog" onClick={() => setPicker(true)}>
                <span className="truncate">{styleShortLabel(style, designs)}</span>
              </button>
              <svg className="select-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="m6 9 6 6 6-6" />
              </svg>
            </div>
          </div>

          {pages.map((page, p) => {
            const first = page.sections[0]!;
            const broken = Boolean(first.newPage) && page.start > 0;
            const last = p === pages.length - 1;
            return (
              <div key={first.id} className={`relative min-w-0 pl-[1.85rem] ${p === 0 ? "mt-7" : "mt-3"} ${broken ? "pt-[2.6rem]" : ""}`}>
                <div className={`absolute left-[0.6rem] bottom-[1.45rem] w-px rounded-[2px] bg-rule ${broken ? "top-[3.3rem]" : "top-[0.8rem]"}`} />

                <span className={`${SECTION_NUMBER} left-0 ${broken ? "top-[2.6rem]" : "top-[0.1rem]"}`}>1</span>

                {broken && (
                  <button
                    type="button"
                    className="absolute right-0 top-0.5 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full! border border-rule bg-panel px-2.5 py-1 text-[0.75rem] font-semibold text-muted transition-colors hover:border-[color-mix(in_srgb,var(--color-danger)_45%,var(--color-rule))] hover:bg-danger-soft hover:text-danger"
                    onClick={() => setRemovingPage(page.start)}
                    aria-label={`Удалить страницу ${p + 1}`}
                  >
                    <TrashIcon size={12} />
                    Удалить страницу
                  </button>
                )}

                {broken && (
                  <div className="absolute left-[-0.25rem] right-[10.25rem] top-0.5 flex items-center gap-2">
                    <span className="h-0 w-5 shrink-0 border-t-[1.5px] border-dashed border-[color-mix(in_srgb,var(--color-accent)_45%,transparent)]" />
                    <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-accent-soft px-2.5 py-1 text-[0.7rem] font-bold uppercase tracking-[0.08em] text-accent">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                        <path d={PAGE_ICON} />
                      </svg>
                      Новая страница
                    </span>
                    <span className="h-0 min-w-0 flex-1 border-t-[1.5px] border-dashed border-[color-mix(in_srgb,var(--color-accent)_45%,transparent)]" />
                  </div>
                )}

                <div className="grid gap-3">
                  {page.sections.map((section, k) => {
                    const i = page.start + k;
                    const where = pages.length > 1 ? `${k + 1} страницы ${p + 1}` : `${k + 1}`;
                    return (
                      <div key={section.id} className="relative min-w-0">
                        {k > 0 && <span className={`${SECTION_NUMBER} left-[-1.85rem] top-[0.1rem]`}>{k + 1}</span>}

                        <span className="mb-1.5 flex items-center gap-2">
                          <input
                            className="min-w-0! flex-1! w-auto! border-0! rounded-none! bg-transparent! px-0! py-px! text-[0.82rem]! font-semibold! text-ink! outline-none! placeholder:font-medium! placeholder:text-muted! focus:shadow-[0_1px_0_var(--color-accent)]!"
                            aria-label={`Заголовок раздела ${where}`}
                            value={section.title}
                            placeholder="Без заголовка"
                            onChange={(e) => patchSection(section.id, { title: e.target.value })}
                          />
                          {i > 0 && (
                            <span>
                              <button
                                type="button"
                                title={section.newPage ? "Продолжить на предыдущей странице — текст раздела останется" : "Начать раздел с новой страницы"}
                                aria-label={section.newPage ? `Продолжить раздел ${where} на предыдущей странице` : `Начать раздел ${where} с новой страницы`}
                                aria-pressed={Boolean(section.newPage)}
                                className={`btn-icon text-[0.8rem] ${section.newPage ? "text-accent" : ""}`}
                                onClick={() => togglePageBreak(i)}
                              >
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                                  <path d={section.newPage ? `${PAGE_ICON}M9 14h6` : `${PAGE_ICON}M12 11v6M9 14h6`} />
                                </svg>
                              </button>
                            </span>
                          )}
                        </span>

                        <RichTextEditor value={section.html} onChange={(html) => patchSection(section.id, { html })} label={`Текст раздела ${where}`} />

                        {content.sections.length > 1 && (
                          <div className="mt-1.5 flex justify-end">
                            <button type="button" className={`${GHOST} -mr-2 hover:text-danger`} aria-label={`Удалить секцию ${where}`} onClick={() => setRemoving(section)}>
                              <TrashIcon size={12} />
                              Удалить секцию
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <button
                        type="button"
                        className={`${GHOST} group relative -ml-2 hover:text-ink aria-expanded:bg-inset aria-expanded:text-ink`}
                        aria-haspopup="listbox"
                        aria-expanded={sectionMenu?.page === p}
                        data-section-toggle=""
                        onClick={(e) => toggleSectionMenu(p, e.currentTarget)}
                      >
                        <span className="absolute left-[-1.35rem] top-1/2 grid h-[1.25rem] w-[1.25rem] -translate-y-1/2 place-items-center rounded-full border border-dashed border-[color-mix(in_srgb,var(--color-accent)_35%,var(--color-rule))] bg-canvas text-muted shadow-[0_0_0_3px_var(--color-canvas)] transition-colors group-hover:border-solid group-hover:border-transparent group-hover:bg-accent-soft group-hover:text-accent group-aria-expanded:border-solid group-aria-expanded:border-transparent group-aria-expanded:bg-accent-soft group-aria-expanded:text-accent">
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
                            <path d="M12 5v14M5 12h14" />
                          </svg>
                        </span>
                        Добавить секцию
                        <svg className="transition-transform group-aria-expanded:rotate-180" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                          <path d="m6 9 6 6 6-6" />
                        </svg>
                      </button>

                      {last && (
                        <button
                          type="button"
                          className={`${GHOST} hover:text-ink`}
                          onClick={() => update({ sections: [...content.sections, { id: makeId(), title: "", html: "Пример содержимого...", newPage: true }] })}
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                            <path d={`${PAGE_ICON}M12 11v6M9 14h6`} />
                          </svg>
                          Добавить страницу
                        </button>
                      )}

                  </div>
                </div>
              </div>
            );
          })}

          {sectionMenu && menuPage && (
            <SectionTitleMenu
              listRef={sectionListRef}
              top={sectionMenu.top}
              left={sectionMenu.left}
              sections={menuPage.sections}
              onPick={(title) => addSection(title, menuPage.start)}
            />
          )}

          <div className="mt-7 grid gap-6">
            {signersList.map((signer, index) => {
              const member = signer.name.trim() ? roster.find((r) => sameName(signer.name, r.name)) : undefined;
              return (
                <div key={index} className="grid grid-cols-3 gap-4 [align-items:end] max-[767px]:grid-cols-[1fr]">
                  <div className="grid min-w-0 gap-2">
                    <label className="form-heading">{index === 0 ? "Автор" : "Подписант"}</label>
                    <SignerPicker
                      keyOf={(r) => r.id}
                      value={signer.name}
                      roster={roster}
                      taken={signersList.filter((_, j) => j !== index).map((s) => s.name)}
                      onType={(name) => editSigner(index, { name })}
                      onPick={(picked) => editSigner(index, { name: picked.name, position: picked.position })}
                    />
                  </div>
                  <div className="grid min-w-0 gap-2">
                    <label className="form-heading">Должность</label>
                    <input className="field field-form" aria-label="Должность подписанта" value={signer.position} onChange={(e) => editSigner(index, { position: e.target.value })} />
                  </div>
                  {index === 0 ? (
                    <div className="grid min-w-0 gap-2">
                      <label className="form-heading">Дата</label>
                      <DatePicker popupClassName="font-site" value={date} today={todayIso()} onChange={setDate} />
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn-icon signer-remove"
                      title="Убрать подписанта"
                      aria-label={`Убрать подписанта ${signer.name || index + 1}`}
                      onClick={() => update({ signers: signersList.filter((_, i) => i !== index) })}
                    >
                      ✕
                    </button>
                  )}
                  {repeatedSigners.has(index) && (
                    <small className="signer-error" role="alert">
                      Этот сотрудник уже есть в подписантах — выберите другого или удалите повтор.
                    </small>
                  )}
                  {member?.honorable ? (
                    <div className="signer-status">
                      <span className="badge-honorable">Достопочтенный</span>
                    </div>
                  ) : null}
                </div>
              );
            })}
            <div className="flex">
              <button type="button" className={`${GHOST} -ml-2 hover:text-ink`} onClick={() => update({ signers: [...signersList, { name: "", position: "" }] })}>
                Добавить подписанта
              </button>
            </div>
          </div>
        </section>

        <section className="relative flex w-full min-w-[20rem] flex-col gap-2 pb-10 md:max-w-[30vw] lg:max-w-[32vw] xl:max-w-[40rem]" aria-label="Лист">
          <ServerSheet serverId={serverId} content={sheet} style={style} placeholders framed revision={designRevision} />
        </section>
      </div>

      <Overlay open={picker} title="Выбор шаблона" onClose={() => setPicker(false)}>
        <div className="flex flex-col gap-6">
          {designs.length > 0 && (
            <section>
              <h4 className="mb-3 font-semibold text-ink">Свои шаблоны</h4>
              <DesignCards
                serverId={serverId}
                designs={designs}
                current={style}
                actionLabel={(design) => `Свой шаблон «${design.name}»`}
                onPick={(design) => {
                  const next = designStyle(design);
                  setStyle(next);
                  setPicker(false);
                  queue({ style: next }, 0);
                }}
              />
            </section>
          )}
          {STYLE_GROUPS.map((group) => (
            <section key={group.title}>
              <h4 className="mb-3 font-semibold text-ink">{group.title}</h4>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,230px))] gap-4">
                {group.styles.map((option) => (
                  <BackgroundCard
                    key={option.id}
                    serverId={serverId}
                    style={option.id}
                    label={option.label}
                    current={style === option.id}
                    note={style === option.id ? "Выбран" : undefined}
                    actionLabel={`${group.title}, ${option.label.toLowerCase()}`}
                    onClick={() => {
                      setStyle(option.id);
                      setPicker(false);
                      queue({ style: option.id }, 0);
                    }}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      </Overlay>

      <ConfirmDialog
        open={removing !== null}
        title="Точно удалить секцию?"
        confirmLabel="Удалить секцию"
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          if (removing) update({ sections: removeSection(content.sections, removing.id) });
          setRemoving(null);
        }}
      />
      <ConfirmDialog
        open={removingPage !== null}
        title="Удалить страницу?"
        confirmLabel="Удалить страницу"
        onCancel={() => setRemovingPage(null)}
        onConfirm={() => {
          if (removingPage !== null) deletePage(removingPage);
          setRemovingPage(null);
        }}
      />
    </div>
  );
}

export function SectionTitleMenu({
  listRef,
  top,
  left,
  sections,
  onPick,
}: {
  listRef: RefObject<HTMLDivElement | null>;
  top: number;
  left: number;
  sections: SheetSection[];
  onPick: (title: string) => void;
}) {
  const free = freeSectionTitles(sections);
  return createPortal(
    <div
      ref={listRef}
      role="listbox"
      aria-label="Заголовок новой секции"
      style={{ top, left }}
      className="dropdown-menu menu-popup font-site"
    >
      {free.map((title) => (
        <button
          key={title || "none"}
          type="button"
          role="option"
          aria-selected={false}
          className="menu-item"
          onClick={() => onPick(title)}
        >
          {title || "Без заголовка"}
        </button>
      ))}
      {!free.length && <div className="menu-empty">Все заголовки на этой странице уже использованы</div>}
    </div>,
    document.body,
  );
}
