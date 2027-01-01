"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import ServerPreview, { type PreviewImage } from "@/components/doc/ServerPreview";
import { DatePicker, SignerPicker, sameName } from "@court/ui";
import type { RosterMember } from "@/lib/roster-member";
import { useViewer } from "@/components/ViewerProvider";
import { IMMUNE_OFFICES } from "@/lib/immunity";
import { SELECTABLE_COURT_BODIES, WARRANT_NUMBER_MAX, WARRANT_TYPES, defaultCourtBody, normalizeWarrantNumber, resolveCourtBody, warrantKind, warrantNumberError } from "@/lib/warrants";
import CourtPicker from "@/components/CourtPicker";
import { COURT_TIMEZONE } from "@/lib/timezone";
import { blobImageUrl } from "@court/core/blob-images";

const courtToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: COURT_TIMEZONE }).format(new Date());

const empty = {
  number: "",
  caseId: "",
  issuerBody: "",
  sign: false,
  subject: "",
  type: "AS",
  reason: "",
  scope: "",
  location: "",
  radius: "",
  expiresAt: "",
  subjectOffice: "",
};

type Me = { displayName: string; position: string; signatureImage: string | null } | null;
type CaseOption = { id: string; title: string };

// Авторизация ордера.
export default function WarrantCreateForm({ me, onCreated }: { me?: Me; onCreated?: (id: string) => void }) {
  const [openedAt] = useState(() => new Date().toISOString());
  const { viewer, refreshViewer } = useViewer();
  const role = viewer?.user.role;
  const [form, setForm] = useState(empty);
  const [issuer, setIssuer] = useState({ name: me?.displayName || "", position: me?.position || "" });
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cases, setCases] = useState<CaseOption[]>([]);
  const picked = issuer.name.trim() ? roster.find((r) => sameName(r.name, issuer.name)) : undefined;
  const signature = picked ? picked.signatureImage : (me?.signatureImage ?? null);

  const kind = useMemo(() => warrantKind(form.type), [form.type]);
  const numberError = form.number ? warrantNumberError(form.number) : null;
  const selectedCase = cases.find((c) => c.id === form.caseId) ?? null;
  const autoBody = defaultCourtBody(role, selectedCase?.title);
  const chosenBody = SELECTABLE_COURT_BODIES.find((x) => x.id === form.issuerBody)?.id ?? autoBody;
  const issuerBody = resolveCourtBody(role, chosenBody, selectedCase?.title);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/roster", { cache: "no-store", signal: controller.signal })
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => setRoster(Array.isArray(list) ? list : []))
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/cases?scope=all", { cache: "no-store", signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setCases(Array.isArray(d?.cases) ? d.cases.map((c: CaseOption) => ({ id: c.id, title: c.title })) : []))
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  const preview = {
    number: normalizeWarrantNumber(form.number) || "Номер не указан",
    type: form.type,
    subject: form.subject,
    status: "ACTIVE",
    reason: form.reason,
    scope: form.scope,
    executors: kind.executors,
    issuerBody,
    issuerPosition: issuer.position.trim(),
    issuedBy: issuer.name.trim(),
    subjectOffice: form.subjectOffice,
    expiresAt: form.expiresAt || null,
    createdAt: openedAt,
    case: selectedCase ? { title: selectedCase.title } : null,
    issuerSignature: signature,
  };

  const previewRequest = JSON.stringify({ kind: "warrant", warrant: preview });
  const [previewImages, setPreviewImages] = useState<PreviewImage[]>([]);
  const [rendering, setRendering] = useState(0);
  const previewStarted = useRef(false);
  useEffect(() => {
    let cancelled = false;
    const delay = previewStarted.current ? 800 : 0;
    previewStarted.current = true;
    const timer = setTimeout(async () => {
      setRendering((n) => n + 1);
      try {
        const response = await fetch("/api/render/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: previewRequest });
        const data = (await response.json().catch(() => ({}))) as { pages?: { src: string; width: number; height: number }[] };
        if (!cancelled && response.ok && data.pages?.length) {
          setPreviewImages(data.pages.map((page, index) => ({ src: blobImageUrl(page.src), page: index + 1, width: page.width, height: page.height })));
        }
      } catch {
        // Попробуем при следующей правке.
      } finally {
        setRendering((n) => n - 1);
      }
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [previewRequest]);
  
  async function create() {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const r = await fetch("/api/warrants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, caseId: form.caseId || null, issuerBody: role === "FEDERAL_JUDGE" ? undefined : chosenBody, issuedBy: issuer.name.trim(), issuerPosition: issuer.position.trim() }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(d.error || "Не удалось авторизовать ордер");
        return;
      }
      if (issuer.name.trim()) {
        fetch("/api/profile", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ signerName: issuer.name.trim(), signerPosition: issuer.position.trim() }) })
          .then(() => refreshViewer())
          .catch(() => undefined);
      }
      setForm(empty);
      onCreated?.(d.id);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5 xl:h-full xl:grid-cols-[minmax(280px,360px)_1fr] xl:grid-rows-[minmax(0,1fr)]">
      <div className="space-y-3 xl:-m-0.5 xl:min-h-0 xl:overflow-y-auto xl:p-0.5">
        <div>
          <div className="label">Номер ордера</div>
          <input
            id="warrant-number"
            className={`field tabular-nums lining-nums`}
            value={form.number}
            maxLength={WARRANT_NUMBER_MAX}
            onChange={(e) => setForm({ ...form, number: e.target.value })}
            placeholder="Например, AS-SC-0042"
            aria-invalid={Boolean(numberError)}
          />
          {numberError && <p className="mt-1 text-xs text-danger">{numberError}</p>}
        </div>
        <div>
          <div className="label">Вид</div>
          <select id="warrant-type" className="field" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            {WARRANT_TYPES.map((x) => (
              <option key={x.id} value={x.id}>{x.label}</option>
            ))}
          </select>
          <p className="mt-1 text-xs text-muted">{kind.summary}</p>
        </div>
        <div>
          <div className="label">Субъект</div>
          <input id="warrant-subject" className="field" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="Лицо, территория или объект" />
        </div>
        <div>
          <div className="label">Должность (иммунитет)</div>
          <select id="warrant-office" className="field" value={form.subjectOffice} onChange={(e) => setForm({ ...form, subjectOffice: e.target.value })}>
            <option value="">Нет</option>
            {IMMUNE_OFFICES.map((x) => (
              <option key={x.id} value={x.id}>{x.label}</option>
            ))}
          </select>
        </div>
        {kind.needsLocation && (
          <div>
            <div className="label">Место</div>
            <input id="warrant-location" className="field" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
          </div>
        )}
        {kind.needsRadius && (
          <div>
            <div className="label">Радиус</div>
            <input id="warrant-radius" className="field" value={form.radius} onChange={(e) => setForm({ ...form, radius: e.target.value })} />
          </div>
        )}
        {kind.needsScope && (
          <div>
            <div className="label">Перечень</div>
            <textarea id="warrant-scope" className={`field min-h-20`} value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })} />
          </div>
        )}
        <div>
          <div className="label">Обращение</div>
          <select id="warrant-case" className="field" value={form.caseId} onChange={(e) => setForm({ ...form, caseId: e.target.value })}>
            <option value="">Без обращения</option>
            {cases.map((c) => (
              <option key={c.id} value={c.id}>{c.title}</option>
            ))}
          </select>
        </div>
        {role !== "FEDERAL_JUDGE" && (
          <CourtPicker id="warrant-body" label="Суд" value={chosenBody} onChange={(issuerBody) => setForm({ ...form, issuerBody })} />
        )}
        <div>
          <div className="label">Основание</div>
          <textarea id="warrant-reason" className={`field min-h-20`} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
        </div>
        <div>
          <div className="label">Срок (МСК)</div>
          <DatePicker id="warrant-expires" withTime label="Срок (МСК)" fieldClassName="py-[.55rem] pl-[.7rem] pr-10" today={courtToday()} value={form.expiresAt} onChange={(expiresAt) => setForm({ ...form, expiresAt })} />
          <p className="mt-1 text-xs text-muted">
            {kind.defaultHours ? `Если не указать — ${kind.defaultHours} ч. с момента авторизации.` : "Если не указать — до исполнения, отмены или отзыва."}
          </p>
        </div>
        <div>
          <div className="label">Автор</div>
          <SignerPicker
            keyOf={(r) => r.userId}
            value={issuer.name}
            roster={roster}
            taken={[]}
            onType={(value) => setIssuer({ ...issuer, name: value.slice(0, 120) })}
            onPick={(m) => setIssuer({ name: m.name, position: m.position || m.positions[0] || "" })}
          />
        </div>
        <div>
          <div className="label">Должность</div>
          <input id="warrant-issuer-position" className="field" value={issuer.position} maxLength={160} onChange={(e) => setIssuer({ ...issuer, position: e.target.value })} placeholder="Должность на бланке ордера" />
        </div>
        {kind.note && <p className="text-xs text-[#8a5a12]">{kind.note}</p>}
        {error && <div className="text-sm text-danger" role="alert">{error}</div>}
        <button onClick={create} className={`btn btn-primary w-full`} disabled={busy || !form.subject.trim() || !form.number.trim() || Boolean(numberError)}>
          {busy ? "Авторизуем…" : "Авторизовать"}
        </button>
      </div>
      <div className="min-w-0 xl:min-h-0">
        <div className="max-w-full border border-rule rounded-[14px] bg-inset p-3 *:mx-auto *:mb-0 *:max-w-[434px] xl:flex xl:h-full xl:justify-center xl:*:h-full xl:*:w-auto! xl:*:max-w-full xl:*:aspect-[794/1123]">
          <ServerPreview images={previewImages} download={false} loading={rendering > 0} />
        </div>
      </div>
    </div>
  );
}
