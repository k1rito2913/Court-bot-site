// Безопасные переходы.
export const DEFAULT_NEXT_PATH = "/cases";

const BLOCKED_PREFIXES = ["/auth/login", "/api/auth/"];

export function safeNextPath(value: string | null | undefined, fallback = DEFAULT_NEXT_PATH): string {
  const raw = (value ?? "").trim();
  if (!raw || raw.length > 512) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(raw)) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return fallback;
  let url: URL;
  try {
    url = new URL(raw, "http://sa-court.invalid");
  } catch {
    return fallback;
  }
  if (url.hostname !== "sa-court.invalid") return fallback;
  const path = `${url.pathname}${url.search}`;
  if (BLOCKED_PREFIXES.some((prefix) => url.pathname === prefix || url.pathname.startsWith(prefix))) return fallback;
  return path || fallback;
}
