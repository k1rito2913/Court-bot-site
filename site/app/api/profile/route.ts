import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { z } from "zod";
import { apiRoute, parseBody } from "@/lib/api";
import { text } from "@/lib/validation";

// Профиль.
async function handlePATCH(req: Request) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const me = g.viewer;
  const body = await parseBody(req, z.object({ signerName: text(120).optional(), signerPosition: text(160).optional() }));
  const data: { signerName?: string | null; signerPosition?: string | null } = {};
  if (body.signerName !== undefined) data.signerName = body.signerName || null;
  if (body.signerPosition !== undefined) data.signerPosition = body.signerPosition || null;
  const profile = await prisma.profile.upsert({ where: { userId: me.userId }, update: data, create: { userId: me.userId, ...data } });
  return NextResponse.json({ signerName: profile.signerName, signerPosition: profile.signerPosition });
}

export const PATCH = apiRoute(handlePATCH);
