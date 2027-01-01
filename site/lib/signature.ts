// Подпись судьи.
export function formatJudgeSignature(raw?: string | null): string {
  const clean = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const space = clean.indexOf(" ");
  const first = space === -1 ? clean : clean.slice(0, space);
  const rest = space === -1 ? "" : clean.slice(space + 1).trim();
  const chars = Array.from(first);
  const letter = chars.find((ch) => /\p{L}/u.test(ch)) ?? chars[0];
  const initial = `${letter.toLocaleUpperCase("ru-RU")}.`;
  return rest ? `${initial} ${rest}` : initial;
}
