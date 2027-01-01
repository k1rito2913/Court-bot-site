export const ENVIRONMENT_LABEL_KEY = "environmentLabel";
export const ENVIRONMENT_LABEL_MAX = 40;

export function environmentLabelOf(settings: unknown): string | null {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return null;
  const value = (settings as Record<string, unknown>)[ENVIRONMENT_LABEL_KEY];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

// Подписи окружений.
export function environmentLabels(servers: readonly { id: string; settings: unknown }[]): Map<string, string> {
  return new Map(
    servers.map((server, index) => [
      server.id,
      environmentLabelOf(server.settings) ?? (servers.length > 1 ? `Окружение ${index + 1}` : "Основное окружение"),
    ]),
  );
}
