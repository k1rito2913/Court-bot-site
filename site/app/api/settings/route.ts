import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { botAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { z } from "zod";
import { apiRoute, parseBody } from "@/lib/api";
import { text } from "@/lib/validation";

const SETTINGS_TTL_MS = 60_000;
type SettingRow = Awaited<ReturnType<typeof prisma.setting.findUnique>>;
let cached: { value: NonNullable<SettingRow>; expiresAt: number } | null = null;

async function readSettings() {
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const value =
    (await prisma.setting.findUnique({ where: { id: "main" } })) ??
    (await prisma.setting.upsert({ where: { id: "main" }, update: {}, create: { id: "main" } }));
  cached = { value, expiresAt: Date.now() + SETTINGS_TTL_MS };
  return value;
}

async function handleGET() {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  return NextResponse.json(await readSettings());
}

async function handlePATCH(req: Request) {
  const g = await guardApi("settings");
  if (g.response) return g.response;
  const body = await parseBody(req, z.object({ courtName: text(160).optional(), stateName: text(160).optional() }));
  const data = { courtName: body.courtName || undefined, stateName: body.stateName || undefined };
  const settings = await prisma.setting.upsert({ where: { id: "main" }, update: data, create: { id: "main", ...data } });
  cached = null;
  await botAudit(g.viewer, { action: "SITE_SETTINGS_UPDATED", entity: "site", summary: "Обновлены реквизиты суда на сайте", after: data });
  return NextResponse.json(settings);
}

export const GET = apiRoute(handleGET);
export const PATCH = apiRoute(handlePATCH);
