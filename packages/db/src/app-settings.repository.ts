import type { SqlExecutor } from "./sql-executor";

export const APP_SETTING = {
  watermark67: "watermark_67",
  documentFeed: "document_feed",
} as const;

export class SqlAppSettingsRepository {
  constructor(private readonly sql: SqlExecutor) {}

  async get<T = Record<string, unknown>>(key: string): Promise<T | null> {
    const rows = await this.sql.query<{ value: T }>(`SELECT value FROM app_settings WHERE key = $1`, [key]);
    return rows[0]?.value ?? null;
  }

  async set(key: string, value: unknown, updatedById: string | null): Promise<void> {
    await this.sql.query(
      `INSERT INTO app_settings (key, value, updated_by_id, updated_at)
       VALUES ($1, $2::jsonb, $3, NOW())
       ON CONFLICT (key) DO UPDATE
         SET value = EXCLUDED.value, updated_by_id = EXCLUDED.updated_by_id, updated_at = NOW()`,
      [key, JSON.stringify(value ?? {}), updatedById],
    );
  }
}
