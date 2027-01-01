import { z } from "zod";
import { normalizeWarrantNumber, warrantNumberError } from "./warrants";
import { PARTY_ROLES } from "@/lib/party-roles";
import { DISCORD_ID_MESSAGE, DISCORD_ID_PATTERN } from "@court/shared/rules";

export const text = (max: number) =>
  z
    .string()
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .pipe(z.string().max(max, `Не длиннее ${max} символов`));

export const requiredText = (max: number, message: string) => text(max).pipe(z.string().min(1, message));

export const longText = (max: number) =>
  z
    .string()
    .transform((value) => value.replace(/\r\n/g, "\n").trim())
    .pipe(z.string().max(max, `Не длиннее ${max} символов`));

export const uuid = z.string().uuid("Некорректный идентификатор");
export const recordId = z.string().min(1, "Не указан идентификатор").max(64, "Некорректный идентификатор");
export function numberOrId(value: string): { seq: number } | { id: string } {
  return /^\d{1,9}$/.test(value) ? { seq: Number(value) } : { id: value };
}
export const discordId = z.string().regex(DISCORD_ID_PATTERN, DISCORD_ID_MESSAGE);

export const partyRole = z.enum(PARTY_ROLES);

export const localDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Укажите дату и время заседания");

const boundedInt = (fallback: number, max: number) =>
  z.preprocess((value) => {
    const number = Number(value);
    return Number.isFinite(number) && number >= 1 ? Math.min(Math.floor(number), max) : fallback;
  }, z.number().int().min(1).max(max)) as unknown as z.ZodType<number>;

export const optionalFilter = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? undefined : value), schema.optional()) as unknown as z.ZodType<
    z.output<T> | undefined
  >;

export const oneOf =<T extends string>(values: readonly T[], fallback: T) =>
  z.preprocess((value) => (values.includes(value as T) ? (value as T) : fallback), z.string()) as unknown as z.ZodType<T>;

export const MAX_PAGE_SIZE = 100;
export const pageQuery = z.object({
  page: boundedInt(1, 10_000),
  pageSize: boundedInt(25, MAX_PAGE_SIZE),
});
export type PageQuery = z.infer<typeof pageQuery>;

export const skipTake = ({ page, pageSize }: PageQuery) => ({ skip: (page - 1) * pageSize, take: pageSize });

export function pageResult<T>(items: T[], total: number, { page, pageSize }: PageQuery) {
  return { items, total, page, pageSize, hasMore: page * pageSize < total };
}

export const warrantNumber = z
  .string()
  .transform((value) => normalizeWarrantNumber(value))
  .superRefine((value, ctx) => {
    const error = warrantNumberError(value);
    if (error) ctx.addIssue({ code: "custom", message: error });
  });
