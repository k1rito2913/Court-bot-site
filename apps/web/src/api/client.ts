export interface ApiErrorBody {
  error: string;
  message: string;
  details?: unknown;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

// Демо-API для UI-кита.
export type DemoHandler = (method: string, path: string, body: unknown) => Response | null | Promise<Response | null>;
let demoHandler: DemoHandler | null = null;

export function setDemoHandler(handler: DemoHandler | null): void {
  demoHandler = handler;
}

const onDemoPage = (): boolean => typeof window !== "undefined" && /^\/uikit(\/|$)/.test(window.location.pathname);

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const demo = demoHandler && onDemoPage() ? await demoHandler(init.method ?? "GET", path, init.body ? JSON.parse(String(init.body)) : undefined) : null;
  const response =
    demo ??
    (await fetch(path, {
      ...init,
      credentials: "include",
      headers: {
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...init.headers,
      },
    }));

  if (response.status === 401) {
    throw new ApiError(401, "UNAUTHORIZED", "Требуется вход");
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as ApiErrorBody | null;
    throw new ApiError(
      response.status,
      body?.error ?? "UNKNOWN",
      body?.message ?? `Ошибка ${response.status}`,
      body?.details,
    );
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export const api = {
  get: <T,>(path: string) => request<T>(path),
  post: <T,>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) }),
  patch: <T,>(path: string, body: unknown) =>
    request<T>(path, { method: "PATCH", body: JSON.stringify(body) }),
  put: <T,>(path: string, body: unknown) =>
    request<T>(path, { method: "PUT", body: JSON.stringify(body) }),
  del: <T,>(path: string) => request<T>(path, { method: "DELETE" }),
};

export function publicUrl(path: string, siteUrl: string | null | undefined): string {
  return siteUrl ? `${siteUrl.replace(/\/+$/, "")}${path}` : path;
}

export const isCalendarHost = (): boolean => window.location.hostname.startsWith("calendar.");

// Отдельный адрес публичных форм: forms.example.com/<адрес формы>.
export const isFormsHost = (): boolean => window.location.hostname.startsWith("forms.");

export function calendarLink(calendarUrl: string | null | undefined, siteUrl?: string | null): string {
  return calendarUrl || publicUrl("/calendar", siteUrl);
}
