"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { freeSectionTitles, insertSection, joinConflict, joinPage, pageStartOf, removePage, removeSection, splitPage } from "@court/core/doc-sections";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { useViewer } from "@/components/ViewerProvider";
import { ErrorState, Loading } from "@/components/ui/States";
import { useToast } from "@/components/ui/Toast";
import { type DocContent, type DocSection, type Signer, htmlToText, makeId, normalizeContent, today } from "@/lib/doc-content";
import { defaultStyleForRole, normalizeDocumentStyle, normalizeStyleRef, stylesForRole } from "@/lib/document-styles";
import BookmarksPanel from "./BookmarksPanel";
import ServerPreview, { storedImages, type PreviewImage, type RenderedPage } from "./ServerPreview";
import { DatePicker, DocumentTitleField, RichTextEditor, SignerPicker, sameName, protectTextFieldTransfer } from "@court/ui";
import type { RosterMember } from "@/lib/roster-member";
import { honorableSealSrc } from "@/lib/roles";
import { COURT_TIMEZONE } from "@/lib/timezone";
import { runAfterEffect } from "@/lib/ui/run-after-effect";
import { blobImageUrl } from "@court/core/blob-images";

type Mode = "template" | "bookmark" | "act";
type Props = { mode: Mode; templateId?: string; bookmarkId?: string; documentId?: string };
type Me = {
  userId: string; name: string; position: string; signerName: string; signerPosition: string; role: string; documentStyle: string;
  canManage: boolean; canManageCases: boolean; canManageHonorable: boolean; honorable: boolean; honorableSeal: string | null; signatureImage: string | null;
};
type TemplateInfo = { id: string; seq: number; name: string; documentType: string };
type ActInfo = {
  id: string | null;
  voidedAt: string | null;
  filedBy: string | null;
  documentNumber: string | null;
  canEdit: boolean;
  ownerId: string | null;
  ownerHonorable: boolean;
  ownerSeal: string | null;
  version: number;
};
type SaveState = "idle" | "saving" | "saved" | "error";
type Revision = { id: string; version: number; title: string; content: string; style: string; authorId: string; createdAt: string };

const textLength = (doc: DocContent) => doc.sections.reduce((sum, s) => sum + htmlToText(s.html).replace(/\s+/g, " ").trim().length, 0);

const plural = (n: number, one: string, few: string, many: string) => {
  const m10 = n % 10;
  const m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
};

function whenLabel(iso: string) {
  const at = new Date(iso);
  const now = new Date();
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((day(now) - day(at)) / 86_400_000);
  const time = at.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: COURT_TIMEZONE });
  const date = diffDays === 0 ? "сегодня" : diffDays === 1 ? "вчера" : at.toLocaleDateString("ru-RU", { day: "numeric", month: "long", timeZone: COURT_TIMEZONE });
  const minutes = Math.max(0, Math.round((now.getTime() - at.getTime()) / 60_000));
  const ago = minutes < 1 ? "только что" : minutes < 60 ? `${minutes} ${plural(minutes, "минуту", "минуты", "минут")} назад` : minutes < 24 * 60 ? `${Math.round(minutes / 60)} ${plural(Math.round(minutes / 60), "час", "часа", "часов")} назад` : "";
  return { date: `${date}, ${time}`, ago };
}

const AUTOSAVE_MS = 1000;

const FORM_FIELD = `field h-11 px-3 py-2 text-[.875rem]`;

const EMPTY: DocContent = { title: "", documentCode: "", caseNumber: "", date: today(), sections: [{ id: "s1", title: "", html: "" }], signers: [] };

class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

async function json<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const { error, code } = data as { error?: string; code?: string };
    throw new RequestError(error || "Запрос не выполнен", res.status, code);
  }
  return data as T;
}

const isVersionConflict = (error: unknown) => error instanceof RequestError && error.code === "VERSION_CONFLICT";

type LoadedAct = {
  id: string; seq: number; title: string; style: string; content: string | null; caseId: string | null; caseTitle: string | null; voidedAt: string | null; filedBy: string | null;
  documentNumber: string | null; canEdit: boolean; template: { id: string; seq: number; name: string } | null; version: number;
  owner: { id: string; honorable: boolean; honorableSeal: string | null };
};

const Chevron = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="flex-none opacity-60"><path d="m9 18 6-6-6-6" /></svg>
);



const TrashIcon = ({ size = 13 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6" />
  </svg>
);


const ownSigner = (profile: Me) => ({
  name: profile.signerName,
  position: profile.signerPosition,
  ...(profile.signatureImage ? { signatureImage: profile.signatureImage } : {}),
});

function withStoredSignature(signer: Signer, profile: Me | null, roster: RosterMember[]): Signer {
  if (signer.signatureImage) return signer;
  const name = signer.name.trim();
  if (!name) return signer;
  if (profile && (sameName(name, profile.signerName) || sameName(name, profile.name)) && profile.signatureImage) {
    return { ...signer, signatureImage: profile.signatureImage };
  }
  const member = roster.find((r) => sameName(name, r.name));
  return member?.signatureImage ? { ...signer, signatureImage: member.signatureImage } : signer;
}

type RenderState = { version: number; shortCode: string; images: RenderedPage[] };

export default function DocumentWorkbench({ mode: initialMode, templateId, bookmarkId, documentId }: Props) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const router = useRouter();
  const { viewer: sessionUser, refreshViewer } = useViewer();
  const sessionUserRef = useRef(sessionUser);
  useLayoutEffect(() => {
    sessionUserRef.current = sessionUser;
  });
  const toast = useToast();
  const ask = useConfirm();
  const [me, setMe] = useState<Me | null>(null);
  const [court, setCourt] = useState({ courtName: "Судебная власть", stateName: "ШТАТ САН-АНДРЕАС" });
  const [content, setContent] = useState<DocContent>(EMPTY);
  // Оформление вместе со ссылкой на свой шаблон листа («ОСНОВА#номер»), если документ на нём построен.
  const [style, setStyle] = useState<string>(normalizeDocumentStyle(undefined));
  const [template, setTemplate] = useState<TemplateInfo | null>(null);
  const [act, setAct] = useState<ActInfo | null>(null);
  const [caseId, setCaseId] = useState("");
  const [cases, setCases] = useState<{ id: string; title: string }[]>([]);
  const [drawer, setDrawer] = useState(mode === "bookmark");
  const [, setSaveState] = useState<SaveState>("idle");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [bookmarksKey, setBookmarksKey] = useState(0);
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
  const [revisions, setRevisions] = useState<Revision[] | null>(null);
  const [revisionsOpen, setRevisionsOpen] = useState(false);
  const [revisionsError, setRevisionsError] = useState("");
  const [viewing, setViewing] = useState<Revision | null>(null);
  const hydrated = useRef(false);

  const loadTemplate = useCallback(async (id: string, profile: Me | null) => {
    const t = await json<{ id: string; seq: number; name: string; documentType: string; style: string; content: string }>(await fetch(`/api/templates/${id}`, { cache: "no-store" }));
    setTemplate({ id: t.id, seq: t.seq, name: t.name, documentType: t.documentType });
    const base = normalizeContent(t.content, { title: t.name });
    setContent((prev) => ({
      ...base,
      title: base.title || t.name,
      date: prev.date || today(),
      caseNumber: prev.caseNumber,
      signers: prev.signers.length ? prev.signers : profile ? [ownSigner(profile)] : [],
    }));
    return t;
  }, []);

  const [render, setRender] = useState<RenderState | null>(null);
  const [pending, setPending] = useState(0);
  const track = useCallback(<T,>(work: Promise<T>): Promise<T> => {
    setPending((n) => n + 1);
    return work.finally(() => setPending((n) => Math.max(0, n - 1)));
  }, []);
  const acceptRender = useCallback((next?: RenderState | null) => {
    if (!next?.images?.length) return;
    setRender((prev) => (prev && prev.version > next.version ? prev : next));
  }, []);
  const loadRender = useCallback(
    async (id: string) => {
      try {
        const res = await json<{ render: RenderState | null }>(await track(fetch(`/api/documents/${id}/render`, { cache: "no-store" })));
        acceptRender(res.render);
      } catch {
        // Попробуем при следующем сохранении.
      }
    },
    [acceptRender, track],
  );
  const linkedAct = useRef<{ id: string; version: number } | null>(null);
  const warnedNumber = useRef<string | null>(null);
  const warnNumber = useCallback(
    (warning?: string) => {
      if (!warning || warnedNumber.current === warning) return;
      warnedNumber.current = warning;
      toast(warning, "info");
    },
    [toast],
  );
  const createRef = useRef<(() => Promise<void>) | null>(null);
  const generateRef = useRef<((current: DocContent) => Promise<void>) | null>(null);
  const templateStart = useRef<string | null>(null);
  const [creating, setCreating] = useState(false);

  const loadAct = useCallback(async (id: string) => {
    const doc = await json<LoadedAct>(await fetch(`/api/documents/${id}`, { cache: "no-store" }));
    const loadedContent = normalizeContent(doc.content || "{}", { title: doc.title, caseNumber: doc.caseTitle || "", date: today() });
    setContent(loadedContent);
    setStyle(normalizeStyleRef(doc.style));
    setCaseId(doc.caseId || "");
    setTemplate(doc.template ? { id: doc.template.id, seq: doc.template.seq, name: doc.template.name, documentType: "" } : null);
    setAct({
      id: doc.id, voidedAt: doc.voidedAt, filedBy: doc.filedBy, documentNumber: doc.documentNumber,
      canEdit: doc.canEdit,
      ownerId: doc.owner.id, ownerHonorable: doc.owner.honorable, ownerSeal: doc.owner.honorableSeal,
      version: doc.version,
    });
    return { id: doc.id, seq: doc.seq, content: loadedContent, caseId: doc.caseId || "" };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const meRes = sessionUserRef.current;
        if (!meRes) throw new Error("Сессия истекла. Войдите снова.");
        const settings = await fetch("/api/settings").then((r) => (r.ok ? r.json() : null));
        if (cancelled) return;
        const u = meRes.user;
        const profile: Me = {
          userId: u.id,
          name: u.name,
          position: u.position,
          signerName: u.signerName || u.name,
          signerPosition: u.signerPosition ?? u.position,
          role: u.role,
          documentStyle: u.documentStyle,
          canManage: meRes.access.canManageTemplates,
          canManageCases: Boolean(meRes.access.canManageCases),
          canManageHonorable: Boolean(meRes.access.canManageHonorable),
          honorable: u.honorable,
          honorableSeal: u.honorableSeal,
          signatureImage: u.signatureImage,
        };
        setMe(profile);
        if (settings) setCourt({ courtName: settings.courtName, stateName: settings.stateName });
        fetch("/api/roster", { cache: "no-store" }).then((r) => (r.ok ? r.json() : [])).then((list) => !cancelled && setRoster(Array.isArray(list) ? list : []));
        const allowed = stylesForRole(profile.role);
        const pickStyle = (value?: string) => {
          const s = normalizeDocumentStyle(value);
          return profile.canManage || allowed.includes(s) ? normalizeStyleRef(value) : defaultStyleForRole(profile.role);
        };
        const mySigner = [ownSigner(profile)];
        fetch("/api/cases?scope=all", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((d) => !cancelled && setCases(d?.cases || []));

        if (initialMode === "template" && templateId) {
          const t = await loadTemplate(templateId, profile);
          setStyle(pickStyle(t.style));
          if (!cancelled && templateId !== String(t.seq)) window.history.replaceState(null, "", `/docflow/template/${t.seq}`);
        } else if (initialMode === "bookmark" && bookmarkId) {
          const b = await json<{ id: string; title: string; style: string; content: string; template: { id: string; seq: number; name: string } | null; documentId?: string | null }>(await fetch(`/api/bookmarks/${bookmarkId}`, { cache: "no-store" }));
          if (b.template) setTemplate({ id: b.template.id, seq: b.template.seq, name: b.template.name, documentType: "" });
          setContent(normalizeContent(b.content, { date: today(), signers: mySigner }));
          setStyle(pickStyle(b.style));
          if (b.documentId) {
            const linked = await fetch(`/api/documents/${b.documentId}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
            if (linked && !linked.deletedAt) {
              linkedAct.current = { id: linked.id, version: linked.version };
              void loadRender(linked.id);
            }
          }
        } else if (initialMode === "act") {
          if (!documentId) throw new Error("Документ не указан");
          const opened = await loadAct(documentId);
          void loadRender(opened.id);
          if (!cancelled && window.location.pathname !== `/docflow/act/${opened.seq}`) window.history.replaceState(null, "", `/docflow/act/${opened.seq}`);
        }
        if (!cancelled) setLoaded(true);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Не удалось открыть документ");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialMode, templateId, bookmarkId, documentId, loadTemplate, loadAct, loadRender]);

  const caseFill = mode === "act" && caseId && cases.length ? { caseId, cases } : null;
  const [caseFilledFor, setCaseFilledFor] = useState<{ caseId: string; cases: unknown } | null>(null);
  if (caseFill && (caseFilledFor?.caseId !== caseFill.caseId || caseFilledFor.cases !== caseFill.cases)) {
    setCaseFilledFor(caseFill);
    const found = cases.find((c) => c.id === caseId);
    if (found) setContent((c) => (c.caseNumber ? c : { ...c, caseNumber: found.title }));
  }

  useEffect(() => {
    if (mode !== "bookmark" || !loaded || !bookmarkId) return;
    if (!hydrated.current) {
      hydrated.current = true;
      return;
    }
    setSaveState("saving");
    const t = setTimeout(async () => {
      try {
        await json(await fetch(`/api/bookmarks/${bookmarkId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content }) }));
        setSaveState("saved");
        setBookmarksKey((k) => k + 1);
        void generateRef.current?.(content);
      } catch {
        setSaveState("error");
      }
    }, AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [content, mode, loaded, bookmarkId]);

  const locked = mode === "act" && Boolean(act) && (!act!.canEdit || Boolean(act!.voidedAt));

  const snapshot = useMemo(() => JSON.stringify({ content, caseId }), [content, caseId]);

  useEffect(() => {
    if (mode === "template" && loaded && templateStart.current === null) templateStart.current = snapshot;
  }, [mode, loaded, snapshot]);

  useEffect(() => {
    if (mode !== "template" || !loaded || creating || templateStart.current === null || snapshot === templateStart.current) return;
    const timer = setTimeout(() => void createRef.current?.(), AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [mode, loaded, creating, snapshot]);
  const dirty = mode === "act" && Boolean(act?.id) && !locked && savedSnapshot !== null && savedSnapshot !== snapshot;

  const update = (patch: Partial<DocContent>) => setContent((c) => ({ ...c, ...patch }));
  const [sectionMenu, setSectionMenu] = useState<{ top: number; left: number } | null>(null);
  const sectionButtonRef = useRef<HTMLButtonElement>(null);
  const sectionListRef = useRef<HTMLDivElement>(null);
  const sectionMenuOpen = sectionMenu !== null;
  useEffect(() => {
    if (!sectionMenuOpen) return;
    const close = () => setSectionMenu(null);
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (sectionButtonRef.current?.contains(target) || sectionListRef.current?.contains(target)) return;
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
  const toggleSectionMenu = () => {
    if (sectionMenuOpen || !sectionButtonRef.current) return setSectionMenu(null);
    const rect = sectionButtonRef.current.getBoundingClientRect();
    setSectionMenu({ top: rect.bottom + 6, left: rect.left });
  };
  // Секция встаёт на своё место по порядку страницы: преамбула, «Установил», «Постановил», «Решил», «Определил».
  const addSection = (title: string) => {
    setContent((c) => ({ ...c, sections: insertSection(c.sections, pageStartOf(c.sections, c.sections.length - 1), { id: makeId(), title, html: "" }) }));
    setSectionMenu(null);
  };
  // Разрыв страницы у секции: поставить — секция и всё после неё уходит на новую страницу;
  // снять — страница присоединяется к предыдущей, если на той нет таких же секций.
  const togglePageBreak = (index: number) => {
    const section = content.sections[index];
    if (!section) return;
    if (!section.newPage) return setContent((c) => ({ ...c, sections: splitPage(c.sections, index) }));
    const clash = joinConflict(content.sections, index);
    if (clash) return toast(`На предыдущей странице уже есть секция «${clash}». Удалите одну из них или оставьте страницу отдельной.`, "error");
    setContent((c) => ({ ...c, sections: joinPage(c.sections, index) }));
  };
  const patchSection = (id: string, patch: Partial<DocSection>) => setContent((c) => ({ ...c, sections: c.sections.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));

  async function deletePage(index: number) {
    // Страница удаляется вместе со всеми своими секциями.
    const ok = await ask({
      title: "Удалить страницу?",
      confirmLabel: "Удалить страницу",
      tone: "danger",
      icon: "trash",
    });
    if (ok) setContent((c) => ({ ...c, sections: removePage(c.sections, index) }));
  }

  useEffect(() => {
    const next = template?.name;
    if (next && document.title !== next) document.title = next;
  });

  const [rememberSigner, setRememberSigner] = useState<{ name: string; position: string } | null>(null);
  useEffect(() => {
    if (!rememberSigner) return;
    const t = setTimeout(() => {
      fetch("/api/profile", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ signerName: rememberSigner.name, signerPosition: rememberSigner.position }) }).catch(() => undefined);
    }, 800);
    return () => clearTimeout(t);
  }, [rememberSigner]);
  const signersList = content.signers.length ? content.signers : [{ name: "", position: "" }];
  const repeatedSigners = new Set(signersList.flatMap((s, i) => (s.name.trim() && signersList.slice(0, i).some((p) => sameName(p.name, s.name)) ? [i] : [])));
  const signatureFor = (name: string) => withStoredSignature({ name, position: "" }, me, roster).signatureImage ?? null;

  const [profileBusy, setProfileBusy] = useState<"" | "seal">("");

  async function changeSeal(file?: File | null) {
    if (!me || profileBusy) return;
    setProfileBusy("seal");
    try {
      let seal: string | null = null;
      if (file) {
        const form = new FormData();
        form.append("file", file);
        seal = (await json<{ honorableSeal: string }>(await fetch("/api/profile/seal", { method: "POST", body: form }))).honorableSeal;
      } else {
        await json(await fetch("/api/profile/seal", { method: "DELETE" }));
      }
      setMe({ ...me, honorable: file ? true : me.honorable, honorableSeal: seal });
      setAct((a) => (a && a.ownerId === me.userId ? { ...a, ownerSeal: seal, ownerHonorable: file ? true : a.ownerHonorable } : a));
      refreshViewer();
      toast(file ? "Печать загружена" : "Возвращена стандартная золотая печать", "ok");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Не удалось изменить печать", "error");
    } finally {
      setProfileBusy("");
    }
  }

  const editSigner = (index: number, patch: Partial<{ name: string; position: string; signatureImage: string | null }>) => {
    const next = signersList.map((s, j) => (j === index ? { ...s, ...patch } : s));
    update({ signers: next });
    if (index === 0) setRememberSigner(next[0]);
  };

  async function addBookmark() {
    try {
      const created = await json<{ id: string }>(await fetch("/api/bookmarks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ templateId: template?.id, content }) }));
      router.push(`/docflow/bookmark/${created.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось добавить закладку");
    }
  }

  // Создание акта.
  async function createActFromTemplate() {
    const sent = snapshot;
    setCreating(true);
    setSaveState("saving");
    try {
      const created = await json<{
        id: string;
        seq: number;
        version: number;
        documentNumber: string | null;
        filedBy: string | null;
        owner: { id: string; honorable: boolean; honorableSeal: string | null };
        render: RenderState | null;
        warning?: string;
      }>(
        await track(
          fetch("/api/documents", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              templateId: template?.id,
              title: content.title.replace(/\s+/g, " ").trim() || undefined,
              style,
              content: JSON.stringify(content),
              caseId: caseId || null,
            }),
          }),
        ),
      );
      setAct({
        id: created.id,
        voidedAt: null,
        filedBy: created.filedBy,
        documentNumber: created.documentNumber,
        canEdit: true,
        ownerId: created.owner.id,
        ownerHonorable: created.owner.honorable,
        ownerSeal: created.owner.honorableSeal,
        version: created.version,
      });
      setSavedSnapshot(sent);
      acceptRender(created.render);
      warnNumber(created.warning);
      setMode("act");
      window.history.replaceState(null, "", `/docflow/act/${created.seq}`);
      setSaveState("saved");
    } catch (e) {
      setSaveState("error");
      toast(e instanceof Error ? e.message : "Не удалось создать акт", "error");
    } finally {
      setCreating(false);
    }
  }

  const generating = useRef(false);
  const generateNext = useRef<DocContent | null>(null);
  async function generateFromBookmark(current: DocContent) {
    if (!bookmarkId) return;
    if (generating.current) {
      generateNext.current = current;
      return;
    }
    generating.current = true;
    try {
      await generateOnce(current);
    } finally {
      generating.current = false;
    }
    const next = generateNext.current;
    generateNext.current = null;
    if (next) await generateFromBookmark(next);
  }

  async function generateOnce(current: DocContent) {
    if (!bookmarkId) return;
    try {
      const linked = linkedAct.current;
      const payload = {
        title: current.title.replace(/\s+/g, " ").trim() || "Документ",
        content: JSON.stringify(current),
      };
      if (!linked) {
        const created = await json<{ id: string; version: number; render: RenderState | null; warning?: string }>(
          await track(
            fetch("/api/documents", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...payload, templateId: template?.id, bookmarkId, style }),
            }),
          ),
        );
        linkedAct.current = { id: created.id, version: created.version };
        acceptRender(created.render);
        warnNumber(created.warning);
      } else {
        const saved = await json<{ id: string; version: number; render: RenderState | null; warning?: string }>(
          await track(
            fetch(`/api/documents/${linked.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...payload, version: linked.version }),
            }),
          ),
        );
        linkedAct.current = { id: saved.id, version: saved.version };
        acceptRender(saved.render);
        warnNumber(saved.warning);
      }
    } catch (e) {
      if (isVersionConflict(e)) setError("Акт этой закладки изменён в другой вкладке. Обновите страницу, чтобы продолжить.");
      else toast(e instanceof Error ? e.message : "Не удалось обновить акт закладки", "error");
    }
  }

  useEffect(() => {
    createRef.current = createActFromTemplate;
    generateRef.current = generateFromBookmark;
  });

  // Сохранение акта.
  const persistAct = useCallback(async (baseVersion?: number): Promise<string | null> => {
    if (!act?.id) return null;
    const payload = JSON.stringify({ content, caseId });
    const body = {
      title: content.title.replace(/\s+/g, " ").trim() || "Документ",
      content: JSON.stringify(content),
      caseId: caseId || null,
      version: baseVersion ?? act.version,
    };
    const saved = await json<{ id: string; version: number; documentNumber: string | null; render?: RenderState | null; warning?: string }>(
      await track(
        fetch(`/api/documents/${act.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      ),
    );
    acceptRender(saved.render);
    warnNumber(saved.warning);
    setAct((a) => (a ? { ...a, id: saved.id, version: saved.version, documentNumber: saved.documentNumber } : a));
    setSavedSnapshot(payload);
    setRevisions(null);
    return saved.id;
  }, [content, caseId, act?.id, act?.version, acceptRender, track, warnNumber]);

  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const saveAct = useCallback(
    async (silent = false) => {
      if (savingRef.current) return;
      savingRef.current = true;
      setSaving(true);
      setSaveState("saving");
      try {
        await persistAct();
        setSaveState("saved");
        setError("");
      } catch (e) {
        setSaveState("error");
        if (isVersionConflict(e)) {
          setConflict(true);
          setError("");
          return;
        }
        const message = e instanceof Error ? e.message : "Ошибка сохранения";
        setError(message);
        if (!silent) toast(message, "error");
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [persistAct, toast],
  );

  useEffect(() => {
    if (mode !== "act" || !loaded || !act?.id || locked || !dirty || conflict || saving) return;
    const timer = setTimeout(() => void saveAct(true), AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [mode, loaded, act?.id, locked, dirty, conflict, saving, snapshot, saveAct]);

  const [deleting, setDeleting] = useState(false);
  async function deleteAct() {
    if (!act?.id) return;
    const ok = await ask({ title: "Удалить акт?", confirmLabel: "Удалить", tone: "danger" });
    if (!ok) return;
    setDeleting(true);
    try {
      await json(await fetch(`/api/documents/${act.id}`, { method: "DELETE" }));
      toast("Акт удалён", "ok");
      router.push("/registry");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Не удалось удалить акт", "error");
      setDeleting(false);
    }
  }

  // Конфликт версий: взять актуальную.
  async function reloadLatest() {
    if (!act?.id) return;
    const ok = await ask({
      title: "Открыть актуальную версию?",
      confirmLabel: "Открыть актуальную",
    });
    if (!ok) return;
    try {
      const fresh = await loadAct(act.id);
      setSavedSnapshot(JSON.stringify(fresh));
      setConflict(false);
      setSaveState("idle");
      setRevisions(null);
      toast("Открыта актуальная версия документа", "ok");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Не удалось загрузить документ", "error");
    }
  }

  // Конфликт версий: сохранить своё.
  async function overwriteWithMine() {
    if (!act?.id) return;
    const ok = await ask({
      title: "Сохранить ваш вариант?",
      confirmLabel: "Сохранить мой вариант",
      tone: "danger",
    });
    if (!ok) return;
    setSaveState("saving");
    try {
      const latest = await json<LoadedAct>(await fetch(`/api/documents/${act.id}`, { cache: "no-store" }));
      if (!latest.canEdit) {
        const fresh = await loadAct(act.id);
        setSavedSnapshot(JSON.stringify(fresh));
        setConflict(false);
        setSaveState("idle");
        toast("Документ уже подписан или заблокирован — показана актуальная версия", "error");
        return;
      }
      await persistAct(latest.version);
      setConflict(false);
      setSaveState("saved");
      toast("Ваш вариант сохранён, прежняя версия — в «Версиях»", "ok");
    } catch (e) {
      setSaveState("error");
      if (isVersionConflict(e)) return;
      toast(e instanceof Error ? e.message : "Не удалось сохранить", "error");
    }
  }

  if (mode === "act" && loaded && savedSnapshot === null) setSavedSnapshot(snapshot);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const loadRevisions = useCallback(async () => {
    if (!act?.id) return;
    setRevisionsError("");
    try {
      const data = await json<{ items: Revision[] }>(await fetch(`/api/documents/${act.id}/revisions`, { cache: "no-store" }));
      setRevisions(data.items);
    } catch (e) {
      setRevisionsError(e instanceof Error ? e.message : "Не удалось загрузить версии");
    }
  }, [act?.id]);

  useEffect(() => {
    if (revisionsOpen && revisions === null) return runAfterEffect(loadRevisions);
  }, [revisionsOpen, revisions, loadRevisions]);

  async function restoreRevision(revision: Revision) {
    if (!act?.id) return;
    const ok = await ask({
      title: `Вернуть версию от ${whenLabel(revision.createdAt).date}?`,
      confirmLabel: "Вернуть эту версию",
    });
    if (!ok) return;
    setViewing(null);
    try {
      const doc = await json<{ id: string; title: string; content: string | null; style: string; version: number }>(
        await fetch(`/api/documents/${act.id}/revisions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revisionId: revision.id }),
        }),
      );
      const restored = normalizeContent(doc.content || "{}", { title: doc.title, date: today() });
      setContent(restored);
      setStyle(normalizeStyleRef(doc.style));
      setAct((a) => (a ? { ...a, version: doc.version } : a));
      setSavedSnapshot(JSON.stringify({ content: restored, caseId }));
      setRevisions(null);
      setSaveState("saved");
      toast(`Версия ${revision.version} восстановлена`, "ok");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Не удалось восстановить версию", "error");
    }
  }

  // Хук до ранних return (React #310).
  const previewContent = useMemo(() => {
    const shown = viewing ? normalizeContent(viewing.content || "{}", { title: viewing.title, date: content.date }) : content;
    return { ...shown, signers: shown.signers.map((s) => withStoredSignature(s, me, roster)) };
  }, [content, viewing, me, roster]);


  const [draftImages, setDraftImages] = useState<PreviewImage[] | null>(null);
  const draftRequest = useMemo(() => {
    if (!loaded || (render && !viewing)) return null;
    const owner = mode === "act";
    return JSON.stringify({
      content: JSON.stringify(previewContent),
      style: viewing ? normalizeStyleRef(viewing.style) : style,
      placeholders: true,
      documentId: owner ? (act?.id ?? null) : null,
      revision: `${act?.ownerHonorable ?? ""}|${act?.ownerSeal ?? ""}|${act?.voidedAt ?? ""}|${act?.documentNumber ?? ""}|${me?.honorable ?? ""}|${me?.honorableSeal ?? ""}`,
    });
  }, [loaded, render, viewing, mode, previewContent, style, act, me]);
  const draftStarted = useRef(false);
  useEffect(() => {
    if (!draftRequest) return;
    let cancelled = false;
    const delay = draftStarted.current ? AUTOSAVE_MS : 0;
    draftStarted.current = true;
    const timer = setTimeout(async () => {
      try {
        const response = await track(fetch("/api/render/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: draftRequest }));
        const data = (await response.json().catch(() => ({}))) as { pages?: { src: string; width: number; height: number }[] };
        if (!cancelled && response.ok && data.pages?.length) {
          setDraftImages(data.pages.map((page, index) => ({ src: blobImageUrl(page.src), page: index + 1, width: page.width, height: page.height })));
        }
      } catch {
        // Попробуем при следующей правке.
      }
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [draftRequest, track]);
  const shownImages: PreviewImage[] = render && !viewing ? storedImages(render.images) : (draftImages ?? []);

  if (error && !loaded) {
    return (
      <main className="page-shell">
        <div className={`card mx-auto max-w-xl`}>
          <ErrorState message={error} />
          <div className="pb-6 text-center">
            <Link href="/docflow" className="btn btn-secondary">К документообороту</Link>
          </div>
        </div>
      </main>
    );
  }
  if (!loaded) {
    return (
      <main className="page-shell">
        <div className={`card mx-auto max-w-xl`}>
          <Loading label="Открываем документ…" />
        </div>
      </main>
    );
  }

  const lastCrumb = content.documentCode.trim() || "Order XXX-0000-0";
  const currentChars = textLength(content);
  const pages: { start: number; sections: DocSection[] }[] = [];
  content.sections.forEach((section, i) => {
    if (i === 0 || section.newPage) pages.push({ start: i, sections: [section] });
    else pages[pages.length - 1].sections.push(section);
  });

  return (
    <main
      className="relative flex flex-1 flex-col px-3 sm:pr-6 sm:pl-4"
      onPaste={protectTextFieldTransfer}
      onDragOver={protectTextFieldTransfer}
      onDrop={protectTextFieldTransfer}
    >
      <div className="min-h-[calc(100vh-56px)] bg-canvas">

        <div className="flex items-center justify-between gap-4 pb-0.5 pt-3.5">
          <nav
            className="flex min-w-0 flex-wrap items-center gap-1.5 text-[0.88rem] text-muted"
            aria-label="Путь"
          >
            <Link
              href="/docflow"
              className="hover:text-accent"
            >
              {court.courtName}
            </Link>

            {template && (
              <>
                <Chevron />
                {mode !== "bookmark" ? (
                  <span className="font-semibold text-ink wrap-anywhere">
                    {template.name}
                  </span>
                ) : (
                  <Link
                    href={`/docflow/template/${template.seq}`}
                    className="hover:text-accent"
                  >
                    {template.name}
                  </Link>
                )}
              </>
            )}

            {mode === "bookmark" && lastCrumb && (
              <>
                <Chevron />
                <span className="font-semibold text-ink wrap-anywhere">
                  {lastCrumb}
                </span>
              </>
            )}
          </nav>

          {template && (
            <button
              type="button"
              className={[
                "btn-icon-box size-[38px] rounded-[10px] shadow-panel hover:border-accent hover:text-accent",
                drawer && "border-accent text-accent",
              ].filter(Boolean).join(" ")}
              onClick={() => setDrawer((v) => !v)}
              aria-expanded={drawer}
              title="Закладки"
              aria-label="Закладки"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path d="M15 4v16" />
              </svg>
            </button>
          )}
        </div>

        <div className="mt-3 flex w-full flex-col gap-2 pb-10 sm:gap-3 md:flex-row md:items-start lg:gap-6">

          <div className="wb-form w-full min-w-0 flex-1">

            <div>
            <div className="flex flex-wrap items-center gap-2.5">
              {mode !== "bookmark" && (
                <>
                  <button
                    type="button"
                    className={`btn btn-secondary h-8! gap-2! rounded-lg! px-3! py-0! text-xs! font-semibold! text-gray-100/80!`}
                    onClick={addBookmark}
                    disabled={!loaded}
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2zM12 7v6M9 10h6" />
                    </svg>
                    Добавить закладку
                  </button>

                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-danger">
                    <div className="h-[7px] w-[7px] rounded-full bg-current shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-danger)_18%,transparent)]" />
                    <span>Изменения не сохраняются</span>
                  </div>

                  <span className="flex-1" />
                </>
              )}
            </div>
            </div>

            {error && loaded && (
              <div className="alert alert-danger mt-3">
                {error}
              </div>
            )}

            {mode === "act" && conflict && (
              <div
                className="alert alert-danger mt-3"
                role="alert"
              >
                <b>
                  Документ уже изменён в другом окне или другим пользователем.
                </b>{" "}
                Ваши правки не сохранены и остаются на экране, чужие изменения тоже
                не перезаписаны. Выберите, какую версию оставить.

                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => void reloadLatest()}
                  >
                    Открыть актуальную версию
                  </button>

                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void overwriteWithMine()}
                  >
                    Сохранить мой вариант
                  </button>
                </div>
              </div>
            )}

            {mode === "act" && revisionsOpen && act?.id && (
              <section
                className="mt-3 overflow-hidden rounded-xl border border-rule bg-panel"
                aria-label="Версии документа"
              >
                <header className="flex items-start justify-between gap-3 border-b border-rule px-3.5 py-3">
                  <div>
                    <b className="text-[0.92rem] text-ink">
                      Версии документа
                    </b>
                  </div>

                  <button
                    type="button"
                    className="btn-icon size-7 rounded-lg text-xs"
                    aria-label="Закрыть версии"
                    onClick={() => {
                      setRevisionsOpen(false);
                      setViewing(null);
                    }}
                  >
                    ✕
                  </button>
                </header>

                {revisionsError ? (
                  <p className="m-0 px-3.5 py-3 text-[0.85rem] text-danger">
                    {revisionsError}
                  </p>
                ) : revisions === null ? (
                  <p className="list-message">
                    Загружаем версии…
                  </p>
                ) : revisions.length === 0 ? (
                  <p className="list-message">
                    Пока пусто
                  </p>
                ) : (
                  <ol className="m-0 grid max-h-104 list-none overflow-y-auto p-0">
                    {revisions.map((revision) => {
                      const doc = normalizeContent(
                        revision.content || "{}",
                        { title: revision.title }
                      );

                      const chars = textLength(doc);
                      const delta = chars - currentChars;

                      const same =
                        JSON.stringify([doc.title, doc.sections]) ===
                        JSON.stringify([content.title, content.sections]);

                      const when = whenLabel(revision.createdAt);
                      const open = viewing?.id === revision.id;

                      const excerpt = htmlToText(
                        doc.sections.map((s) => s.html).join("\n")
                      )
                        .replace(/\s+/g, " ")
                        .trim();

                      return (
                        <li
                          key={revision.id}
                          className={[
                            "grid gap-1.5 border-b border-rule px-3.5 py-3",
                            "last:border-b-0",
                            open &&
                              "bg-accent-soft shadow-[inset_3px_0_0_var(--color-accent)]",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                        >
                          <div className="flex flex-wrap items-baseline gap-2 text-[0.85rem] text-ink">
                            <b>{when.date}</b>
                            {when.ago && (
                              <span className="text-[0.76rem] text-muted">
                                {when.ago}
                              </span>
                            )}
                          </div>

                          <div className="wrap-anywhere text-[0.86rem] font-semibold text-ink">
                            {doc.title.replace(/\s+/g, " ").trim() || "Без названия"}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[0.78rem] text-muted">
                            {doc.sections.length}{" "}
                            {plural(
                              doc.sections.length,
                              "раздел",
                              "раздела",
                              "разделов"
                            )}{" "}
                            · {chars.toLocaleString("ru-RU")}{" "}
                            {plural(chars, "знак", "знака", "знаков")}

                            <span
                              className={[
                                "rounded-full px-1.5 py-px font-semibold",
                                same
                                  ? "bg-ok-soft text-ok"
                                  : delta !== 0
                                    ? "bg-accent-soft text-accent"
                                    : "bg-inset text-muted",
                              ].join(" ")}
                            >
                              {same
                                ? "как сейчас"
                                : delta > 0
                                  ? `на ${delta.toLocaleString("ru-RU")} ${plural(delta, "знак", "знака", "знаков")} больше, чем сейчас`
                                  : delta < 0
                                    ? `на ${(-delta).toLocaleString("ru-RU")} ${plural(-delta, "знак", "знака", "знаков")} меньше, чем сейчас`
                                    : "столько же знаков, текст другой"}
                            </span>
                          </div>

                          {excerpt && (
                            <p className="m-0 wrap-anywhere text-[0.8rem] leading-[1.45] text-muted">
                              {excerpt.length > 160
                                ? `${excerpt.slice(0, 160)}…`
                                : excerpt}
                            </p>
                          )}

                          <div className="mt-0.5 flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              className="btn btn-secondary btn-compact"
                              onClick={() =>
                                setViewing(open ? null : revision)
                              }
                              aria-pressed={open}
                            >
                              {open ? "Скрыть" : "Посмотреть"}
                            </button>

                            <button
                              type="button"
                              className="btn btn-secondary btn-compact"
                              onClick={() => void restoreRevision(revision)}
                              disabled={locked || same}
                            >
                              Вернуть
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>
            )}

            {mode === "act" && act?.voidedAt && (
              <div className="alert alert-danger mt-3">
                <b>Документ аннулирован.</b> Этот акт больше не действует.
              </div>
            )}

            {mode === "act" && locked && !act?.voidedAt && (
              <div className="mt-3 wrap-anywhere rounded-[10px] border border-[color-mix(in_srgb,var(--color-ok)_35%,var(--color-rule))] bg-ok-soft px-3.5 py-2.5 text-[0.85rem] text-ok">
                <b>Только просмотр.</b> Редактирование этого акта вам недоступно.
              </div>
            )}

            {mode === "act" && act?.id && !act.voidedAt && me?.canManageCases && (
              <div className="mt-3">
                <button type="button" className={`btn btn-danger py-1.5!`} onClick={() => void deleteAct()} disabled={deleting}>
                  {deleting ? "Удаляем…" : "Удалить акт"}
                </button>
              </div>
            )}

            <div className="mt-7 grid min-w-0 gap-2">
              <span className="form-heading">
                Обращение
              </span>

              <div className="relative w-full">
                <select
                  className={`${FORM_FIELD} appearance-none`}
                  disabled={locked}
                  value={caseId}
                  onChange={(e) => {
                    setCaseId(e.target.value);
                    update({
                      caseNumber:
                        cases.find((c) => c.id === e.target.value)?.title || "",
                    });
                  }}
                >
                  <option value="">Без обращения</option>

                  {caseId && !cases.some((c) => c.id === caseId) && (
                    <option value={caseId}>
                      {content.caseNumber || "Текущее обращение"}
                    </option>
                  )}

                  {cases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>

                <svg
                  className="select-chevron"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </div>
            </div>


            <div className="mt-7 grid min-w-0 gap-2">
              <label htmlFor="document-title" className="form-heading">
                Название
              </label>
              <DocumentTitleField id="document-title" disabled={locked} value={content.title} onChange={(title) => update({ title })} />
            </div>

            <div className="mt-7 grid min-w-0 gap-2">
              <label className="form-heading">
                Код документа
              </label>

              <input
                className={FORM_FIELD}
                disabled={locked}
                value={content.documentCode}
                onChange={(e) =>
                  update({ documentCode: e.target.value })
                }
              />
            </div>

            {pages.map((page, p) => {
              const i = page.start;
              const section = page.sections[0];
              const broken = Boolean(section.newPage) && i > 0;
              const last = p === pages.length - 1;
              return (
                <div
                  key={section.id}
                  className={[
                    "relative min-w-0 pl-[1.85rem]",
                    p === 0 ? "mt-7" : "mt-3",
                    broken && "pt-[2.6rem]",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  <div
                    className={[
                      "absolute left-[0.6rem] w-px rounded-[2px] bg-rule",
                      p === 0 ? "top-[0.8rem]" : "-top-3",
                      last && !locked ? "bottom-[1.45rem]" : "bottom-0",
                    ].join(" ")}
                  />

                  <span className={`absolute left-0 ${broken ? "top-[2.6rem]" : "top-[0.1rem]"} grid h-5 w-5 place-items-center rounded-full bg-accent-soft text-[0.65rem] font-bold text-accent shadow-[0_0_0_3px_var(--color-canvas)]`}>
                    {i + 1}
                  </span>

                  {broken && !locked && (
                        <button
                          type="button"
                          className="absolute right-0 top-0.5 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-rule bg-panel px-2.5 py-1 text-[0.75rem] font-semibold text-muted transition-colors hover:border-[color-mix(in_srgb,var(--color-danger)_45%,var(--color-rule))] hover:bg-danger-soft hover:text-danger focus-visible:outline-2 focus-visible:outline-danger focus-visible:outline-offset-2"
                          onClick={() => void deletePage(i)}
                          aria-label={`Удалить страницу, начинающуюся с раздела ${i + 1}`}
                        >
                          <TrashIcon size={12} />
                          Удалить страницу
                        </button>
                  )}

                  {broken && (
                    <div className={`absolute -left-1 top-0.5 flex items-center gap-2 ${locked ? "right-0" : "right-41"}`}>
                      <span className="h-0 w-5 shrink-0 border-t-[1.5px] border-dashed border-[color-mix(in_srgb,var(--color-accent)_45%,transparent)]" />

                      <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-accent-soft px-2.5 py-1 text-[0.7rem] font-bold uppercase tracking-[0.08em] text-accent">
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          aria-hidden
                        >
                          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5" />
                        </svg>
                        Новая страница
                      </span>

                      <span className="h-0 min-w-0 flex-1 border-t-[1.5px] border-dashed border-[color-mix(in_srgb,var(--color-accent)_45%,transparent)]" />
                    </div>
                  )}

                  <div className="grid gap-3">
                    {page.sections.map((section, k) => {
                      const i = page.start + k;
                      return (
                        <div key={section.id} className="relative min-w-0">
                          {k > 0 && (
                            <span className="absolute left-[-1.85rem] top-[0.1rem] grid h-5 w-5 place-items-center rounded-full bg-accent-soft text-[0.65rem] font-bold text-accent shadow-[0_0_0_3px_var(--color-canvas)]">
                              {i + 1}
                            </span>
                          )}

                          <span className="mb-1.5 flex items-center gap-2">
                    <input
                      className="min-w-0 flex-1 border-0 bg-transparent px-0 py-px text-[0.82rem] font-semibold text-ink outline-hidden placeholder:font-medium placeholder:text-muted focus:shadow-[0_1px_0_var(--color-accent)]"
                      aria-label={`Заголовок раздела ${i + 1}`}
                      disabled={locked}
                      value={section.title}
                      placeholder="Без заголовка"
                      onChange={(e) =>
                        patchSection(section.id, {
                          title: e.target.value,
                        })
                      }
                    />

                    {!locked && i > 0 && (
                      <span>
                        <button
                          type="button"
                          title={
                            section.newPage
                              ? "Продолжить на предыдущей странице — текст раздела останется"
                              : "Начать раздел с новой страницы"
                          }
                          aria-label={
                            section.newPage
                              ? `Продолжить раздел ${i + 1} на предыдущей странице`
                              : `Начать раздел ${i + 1} с новой страницы`
                          }
                          aria-pressed={Boolean(section.newPage)}
                          className={[
                            "btn-icon text-[0.8rem]",
                            section.newPage && "text-accent",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          onClick={() => togglePageBreak(i)}
                        >
                          <svg
                            width="13"
                            height="13"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            aria-hidden
                          >
                            <path
                              d={
                                section.newPage
                                  ? "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 14h6"
                                  : "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M12 11v6M9 14h6"
                              }
                            />
                          </svg>
                        </button>
                      </span>
                    )}
                          </span>

                  <RichTextEditor
                    value={section.html}
                    disabled={locked}
                    onChange={(html) =>
                      patchSection(section.id, { html })
                    }
                    label={`Текст раздела ${i + 1}`}
                  />

                  {!locked && content.sections.length > 1 && (
                    <div className="mt-1.5 flex justify-end">
                      <button
                        type="button"
                        className="btn-text -mr-2 hover:text-danger"
                        onClick={async () => {
                          const ok = await ask({
                            title: `Точно удалить секцию?`,
                            confirmLabel: "Удалить секцию",
                            tone: "danger",
                            icon: "trash",
                          });

                          if (ok) {
                            setContent((c) => ({ ...c, sections: removeSection(c.sections, section.id) }));
                          }
                        }}
                      >
                        <TrashIcon size={12} />
                        Удалить секцию
                      </button>
                    </div>
                  )}
                        </div>
                      );
                    })}

                    {!locked && last && (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <button
                    ref={sectionButtonRef}
                    type="button"
                    className="btn-text group relative -ml-2 aria-expanded:bg-inset aria-expanded:text-ink"
                    aria-haspopup="listbox"
                    aria-expanded={sectionMenuOpen}
                    onClick={toggleSectionMenu}
                  >
                    <span className="absolute left-[-1.35rem] top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded-full border border-dashed border-[color-mix(in_srgb,var(--color-accent)_35%,var(--color-rule))] bg-canvas text-muted shadow-[0_0_0_3px_var(--color-canvas)] transition-colors group-hover:border-solid group-hover:border-transparent group-hover:bg-accent-soft group-hover:text-accent group-aria-expanded:border-solid group-aria-expanded:border-transparent group-aria-expanded:bg-accent-soft group-aria-expanded:text-accent">
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
                        <path d="M12 5v14M5 12h14" />
                      </svg>
                    </span>
                    Добавить секцию
                    <svg className="transition-transform group-aria-expanded:rotate-180" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    className="btn-text"
                    onClick={() =>
                      update({
                        sections: [
                          ...content.sections,
                          {
                            id: makeId(),
                            title: "",
                            html: "",
                            newPage: true,
                          },
                        ],
                      })
                    }
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M12 11v6M9 14h6" />
                    </svg>
                    Добавить страницу
                  </button>

                  {sectionMenu &&
                    createPortal(
                      (() => {
                        const free = freeSectionTitles(page.sections);
                        return (
                          <div
                            ref={sectionListRef}
                            role="listbox"
                            aria-label="Заголовок новой секции"
                            style={{ top: sectionMenu.top, left: sectionMenu.left }}
                            className="dropdown-menu menu-popup"
                          >
                            {free.map((title) => (
                              <button
                                key={title || "none"}
                                type="button"
                                role="option"
                                aria-selected={false}
                                className="menu-item"
                                onClick={() => addSection(title)}
                              >
                                {title || "Без заголовка"}
                              </button>
                            ))}
                            {!free.length && (
                              <div className="max-w-60 px-2.5 py-1.5 text-[0.8rem] text-muted">
                                Все заголовки на этой странице уже использованы
                              </div>
                            )}
                          </div>
                        );
                      })(),
                      document.body,
                    )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            <div className="mt-7 grid gap-6">
              {signersList.map((signer, i) => {
                const member = signer.name.trim()
                  ? roster.find((r) =>
                      sameName(signer.name, r.name)
                    )
                  : undefined;

                return (
                  <div key={i} className="grid grid-cols-3 gap-4 [align-items:end] max-[767px]:grid-cols-[1fr]">

                    <div className="grid min-w-0 gap-2">
                      <label className="form-heading">
                        {i === 0 ? "Автор" : "Подписант"}
                      </label>

                      <SignerPicker
                        keyOf={(r) => r.userId}
                        value={signer.name}
                        roster={roster}
                        taken={signersList
                          .filter((_, j) => j !== i)
                          .map((s) => s.name)}
                        disabled={locked}
                        onType={(value) =>
                          editSigner(i, {
                            name: value,
                            signatureImage: signatureFor(value),
                          })
                        }
                        onPick={(m) =>
                          editSigner(i, {
                            name: m.name,
                            position:
                              m.position ||
                              m.positions[0] ||
                              "",
                            signatureImage: m.signatureImage,
                          })
                        }
                      />
                    </div>

                    <div className="grid min-w-0 gap-2">
                      <label className="form-heading">
                        Должность
                      </label>

                      <input
                        className={FORM_FIELD}
                        disabled={locked}
                        value={signer.position}
                        onChange={(e) =>
                          editSigner(i, {
                            position: e.target.value,
                          })
                        }
                      />
                    </div>

                    {i === 0 ? (
                      <div className="grid min-w-0 gap-2">
                        <label className="form-heading">
                          Дата
                        </label>

                        <DatePicker
                          disabled={locked}
                          value={content.date}
                          today={today()}
                          onChange={(date) => update({ date })}
                        />
                      </div>
                    ) : !locked ? (
                      <button
                        type="button"
                        className="btn-icon signer-remove"
                        title="Убрать подписанта"
                        aria-label={`Убрать подписанта ${
                          signer.name || i + 1
                        }`}
                        onClick={() =>
                          update({
                            signers: content.signers.filter(
                              (_, j) => j !== i
                            ),
                          })
                        }
                      >
                        ✕
                      </button>
                    ) : (
                      <span />
                    )}

                    {repeatedSigners.has(i) && (
                      <small
                        className="signer-error"
                        role="alert"
                      >
                        Этот сотрудник уже есть в подписантах — выберите
                        другого или удалите повтор.
                      </small>
                    )}

                    {member?.honorable ? (
                      <div className="signer-status">
                        <span className="badge-honorable">
                          Достопочтенный
                        </span>
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {!locked && (
                <div className="flex">
                  <button
                    type="button"
                    className="btn-text -ml-2"
                    onClick={() =>
                      update({
                        signers: [
                          ...signersList,
                          { name: "", position: "" },
                        ],
                      })
                    }
                  >
                    Добавить подписанта
                  </button>
                </div>
              )}

              {me && !locked && (
                <div className="grid gap-3">
                  {me.honorable && (
                    <div className="grid gap-2 rounded-xl border border-gold bg-gold-soft px-[.9rem] py-[.8rem]">
                      <div className="grid gap-[.15rem] [&_b]:text-[.85rem] [&_span]:text-[.75rem] [&_span]:text-muted">
                        <b>Печать Достопочтенного</b>
                      </div>

                      <div className="flex flex-wrap items-center gap-[.8rem]">
                        <img
                          src={honorableSealSrc(me)}
                          alt="Печать Достопочтенного"
                          className="h-14 w-14 object-contain"
                        />

                        <label
                          className={`btn btn-secondary py-1.5! cursor-pointer ${
                            profileBusy
                              ? "pointer-events-none opacity-60"
                              : ""
                          }`}
                        >
                          {profileBusy === "seal"
                            ? "Загрузка…"
                            : me.honorableSeal
                              ? "Заменить печать"
                              : "Загрузить свою печать"}

                          <input
                            className="hidden"
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            disabled={profileBusy !== ""}
                            onChange={(e) => {
                              void changeSeal(
                                e.target.files?.[0]
                              );
                              e.target.value = "";
                            }}
                          />
                        </label>

                        {me.honorableSeal && (
                          <button
                            type="button"
                            className="text-[0.85rem] font-semibold text-accent hover:underline"
                            onClick={() => void changeSeal(null)}
                            disabled={profileBusy !== ""}
                          >
                            Стандартная золотая
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex w-full min-w-[20rem] flex-col gap-2 pb-10 md:max-w-[30vw] lg:max-w-[32vw] xl:max-w-160 relative">

                {viewing && (
                  <div
                    className="mb-3 flex flex-wrap items-center justify-between gap-x-3.5 gap-y-2 rounded-[10px] border border-[color-mix(in_srgb,var(--color-accent)_35%,var(--color-rule))] bg-accent-soft px-3 py-2.5"
                    role="status"
                  >
                    <div className="grid min-w-0 gap-px">
                      <b className="text-[0.88rem] text-accent">
                        Версия от {whenLabel(viewing.createdAt).date}
                      </b>

                      <span className="text-[0.78rem] text-muted">
                        Так документ выглядел тогда. Текст слева — текущий,
                        он не изменён.
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        className={`btn btn-secondary py-1.5!`}
                        onClick={() => setViewing(null)}
                      >
                        К текущему
                      </button>

                      <button
                        type="button"
                        className={`btn btn-primary py-1.5!`}
                        onClick={() =>
                          void restoreRevision(viewing)
                        }
                        disabled={locked}
                      >
                        Вернуть эту версию
                      </button>
                    </div>
                  </div>
                )}

                <ServerPreview
                  bare
                  images={shownImages}
                  download={!viewing}
                  loading={pending > 0}
                />
          </div>
        </div>

        {template && (
          <BookmarksPanel
            open={drawer}
            templateId={template.id}
            templateNumber={template.seq}
            activeId={bookmarkId}
            refreshKey={bookmarksKey}
            onClose={() => setDrawer(false)}
          />
        )}
      </div>
    </main>
  );
}
