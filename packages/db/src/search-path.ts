export const MODULE_SCHEMAS = ["public", "users", "servers", "discord", "payments", "moderation", "admin", "site"] as const;
export const SEARCH_PATH = MODULE_SCHEMAS.join(", ");
