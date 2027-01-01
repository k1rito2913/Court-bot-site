import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { DiscordIcon } from "@court/ui/icons";
import { UserChip } from "@court/ui/user-chip";
import { ApiError, api } from "../api/client";
import { usePageTitle } from "../api/url-state";
import { LoadingState } from "../components/ui";
import NotFound from "./NotFound";
import { FormView, type Answers } from "./forms/FormView";
import { Icon } from "./forms/parts";
import type { AnswerValue, FormField } from "./forms/model";

interface PublicFormData {
  title: string;
  slug: string;
  state: "open" | "auth_required" | "blocked";
  requiresAuth: boolean;
  owner: Owner;
  fields: FormField[];
  viewer: Viewer | null;
}

type Owner = { name: string; iconUrl: string | null };
type Viewer = { discordUserId: string; username: string; name: string; avatarUrl: string | null };

const SEND_ICON = "M22 2 11 13M22 2l-7 20-4-9-9-4z";
const TITLE = "m-0 text-[1.0625rem] font-semibold tracking-[-0.011em] text-ink [overflow-wrap:anywhere]";

const draftKey = (slug: string) => `form-draft:${slug}`;

// Незаконченные ответы переживают вход через Discord и случайное обновление страницы.
function readDraft(slug: string): Answers {
  try {
    const raw = window.sessionStorage.getItem(draftKey(slug));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Answers) : {};
  } catch {
    return {};
  }
}

function writeDraft(slug: string, answers: Answers | null): void {
  try {
    if (answers) window.sessionStorage.setItem(draftKey(slug), JSON.stringify(answers));
    else window.sessionStorage.removeItem(draftKey(slug));
  } catch {
    // Без хранилища черновик просто не сохранится.
  }
}

const isEmpty = (value: AnswerValue | undefined): boolean =>
  value === null || value === undefined || (typeof value === "string" && !value.trim()) || (Array.isArray(value) && value.length === 0);

// Проверка до отправки; остальное перепроверит сервер.
function check(fields: FormField[], answers: Answers): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of fields) {
    if (field.type === "info") continue;
    const value = answers[field.id];
    if (isEmpty(value)) {
      if (field.required) errors[field.id] = field.type === "image" ? "Прикрепите изображение" : "Обязательное поле";
    } else if (field.type === "number" && !Number.isFinite(Number(String(value).trim().replace(",", ".")))) {
      errors[field.id] = "Введите число";
    }
  }
  return errors;
}

const readFile = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Не удалось прочитать файл"));
    reader.readAsDataURL(file);
  });

// Публичная страница заполнения формы.
export default function PublicForm() {
  const { slug = "" } = useParams<{ slug: string }>();
  const form = useQuery({
    queryKey: ["public-form", slug],
    queryFn: () => api.get<PublicFormData>(`/api/public/forms/${slug}`),
    enabled: Boolean(slug),
    retry: false,
    refetchOnWindowFocus: false,
  });
  usePageTitle(slug ? (form.data?.title ?? "Форма") : "Страница не найдена");

  // Открыт корень адреса форм или чужой путь — обычная страница 404.
  if (!slug) return <NotFound publicPage />;

  if (form.isLoading) {
    return (
      <Shell>
        <LoadingState label="Загружаем форму" />
      </Shell>
    );
  }

  if (form.isError || !form.data) {
    const missing = form.error instanceof ApiError && form.error.status === 404;
    return (
      <div className="text-center">
      <Shell>
        <Notice
          title={missing ? "Форма не найдена" : "Не удалось открыть форму"}
          text={missing ? "Проверьте ссылку: возможно, форму удалили или изменили её адрес." : (form.error?.message ?? "Попробуйте обновить страницу.")}
          action={
            missing ? null : (
              <button type="button" className="btn btn-secondary" onClick={() => void form.refetch()}>
                Повторить
              </button>
            )
          }
        />
      </Shell>
      </div>
    );
  }

  const data = form.data;
  const refresh = () => void form.refetch();

  return (
    <Shell owner={data.owner} viewer={data.viewer} onLogout={refresh}>
      {data.state === "auth_required" ? (
        <LoginGate data={data} />
      ) : data.state === "blocked" ? (
        <Notice title={data.title} text="Вам закрыт доступ к этой форме. Если это ошибка, обратитесь к руководству" />
      ) : (
        <FillForm key={data.slug} data={data} onAuthLost={refresh} />
      )}
    </Shell>
  );
}

// Страница: шапка с ведомством и тем, кто заполняет, ниже — карточки.
function Shell({ owner, viewer, onLogout, children }: { owner?: Owner; viewer?: Viewer | null; onLogout?: () => void; children: ReactNode }) {
  return (
    <main className="min-h-screen bg-canvas px-4 pb-16 pt-6 md:pt-8">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-2.5">
        {owner && (
          <header className="mb-4 flex items-center justify-end gap-4">
           
            {viewer && onLogout && <ViewerBadge viewer={viewer} onLogout={onLogout} />}
          </header>
        )}
        {children}
      </div>
    </main>
  );
}

// Кто заполняет: имя, «Выйти» и аватар справа.
function ViewerBadge({ viewer, onLogout }: { viewer: Viewer; onLogout: () => void }) {
  const logout = async (): Promise<void> => {
    await api.post("/api/auth/logout").catch(() => undefined);
    onLogout();
  };

  // У «Выйти» такое же поле справа, как у профиля, поэтому имя и «Выйти» стоят по одному краю.
  return (
    <div className="flex min-w-0 flex-col items-end gap-0.5">
      <UserChip user={viewer} className="ml-0" />
      <button type="button" className="link-muted px-1.5 text-[.75rem] leading-none" onClick={() => void logout()}>
        Выйти
      </button>
    </div>
  );
}

// Заголовок формы и ведомство, которое собирает ответы.
function TitleCard({ data }: { data: PublicFormData }) {
  return (
    <section className="card px-5 py-5 max-[480px]:px-4">
      <h1 className={TITLE}>{data.title}</h1>
      <p className="caption-faint m-0 mt-1 text-[.75rem]">Для структуры «{data.owner.name}»</p>
    </section>
  );
}

function Notice({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <section className="card px-5 py-6 max-[480px]:px-4">
      <h1 className={TITLE}>{title}</h1>
      <p className="m-0 mt-2 text-muted">{text}</p>
      {action && <div className="mt-5">{action}</div>}
    </section>
  );
}

function LoginGate({ data }: { data: PublicFormData }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const login = async (): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      // После входа сервер вернёт сюда же: адрес проверяется на сервере.
      const returnTo = `${window.location.origin}${window.location.pathname}`;
      const { url } = await api.get<{ url: string }>(`/api/auth/discord?returnTo=${encodeURIComponent(returnTo)}`);
      window.location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось начать вход");
      setPending(false);
    }
  };

  return (
    <>
      <TitleCard data={data} />
      <section className="card px-5 py-6 max-[480px]:px-4">
        <p className="m-0 text-muted">Чтобы заполнить форму, войдите через Discord.</p>
        {error && <p className="alert alert-danger mb-0 mt-4">{error}</p>}
        <button type="button" className="btn btn-primary btn-discord mt-5" onClick={() => void login()} disabled={pending}>
          <DiscordIcon />
          {pending ? "Открываем Discord" : "Войти через Discord"}
        </button>
      </section>
    </>
  );
}

function FillForm({ data, onAuthLost }: { data: PublicFormData; onAuthLost: () => void }) {
  const [answers, setAnswers] = useState<Answers>(() => readDraft(data.slug));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);

  const questions = data.fields.filter((field) => field.type !== "info");

  const change = (fieldId: string, value: AnswerValue) => {
    const next = { ...answers, [fieldId]: value };
    setAnswers(next);
    writeDraft(data.slug, next);
    if (errors[fieldId]) setErrors(({ [fieldId]: _fixed, ...rest }) => rest);
  };

  const upload = async (file: File): Promise<string> => {
    const { id } = await api.post<{ id: string }>(`/api/public/forms/${data.slug}/uploads`, { data: await readFile(file) });
    return id;
  };

  const focusFirst = (found: Record<string, string>) => {
    if (Object.keys(found).length) requestAnimationFrame(() => document.querySelector("[role='alert']")?.scrollIntoView({ block: "center", behavior: "smooth" }));
  };

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setFailure(null);
    const found = check(data.fields, answers);
    setErrors(found);
    if (Object.keys(found).length) return focusFirst(found);

    setSending(true);
    try {
      await api.post(`/api/public/forms/${data.slug}/responses`, { answers });
      writeDraft(data.slug, null);
      setAnswers({});
      setDone(true);
      window.scrollTo({ top: 0 });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return onAuthLost();
      if (err instanceof ApiError && err.details && typeof err.details === "object" && !Array.isArray(err.details)) {
        const fromServer = err.details as Record<string, string>;
        setErrors(fromServer);
        focusFirst(fromServer);
      }
      setFailure(err instanceof Error ? err.message : "Не удалось отправить ответ");
    } finally {
      setSending(false);
    }
  };

  if (done) {
    return (
      <>
        <TitleCard data={data} />
      <div className="text-center">
        <Notice
          title="Ответ отправлен"
          text="Спасибо! Ваш ответ получен."
          action={
            <button type="button" className="btn btn-secondary text-center" onClick={() => setDone(false)}>
              Отправить ещё один ответ
            </button>
          }
          />
      </div>
      </>
    );
  }

  if (questions.length === 0) {
    return (
      <>
        <TitleCard data={data} />
        {data.fields.length > 0 && <FormView fields={data.fields} />}
        <section className="card px-5 py-5 text-muted">В форме пока нет вопросов — загляните позже.</section>
      </>
    );
  }

  return (
    <form className="flex flex-col gap-2.5" onSubmit={(event) => void submit(event)} noValidate>
      <TitleCard data={data} />
      <FormView fields={data.fields} answers={answers} errors={errors} onChange={change} onUpload={upload} />

      <section className="card flex flex-wrap items-center gap-3 px-4 py-3.5">
        <button type="submit" className="btn btn-primary" disabled={sending}>
          <Icon d={SEND_ICON} size={15} />
          {sending ? "Отправляем…" : "Отправить"}
        </button>
        {failure && (
          <p className="m-0 min-w-0 flex-1 text-[.8125rem] font-medium text-danger" role="alert">
            {failure}
          </p>
        )}
      </section>
    </form>
  );
}
