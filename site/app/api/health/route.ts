import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// Проверка сайта.
export async function GET() {
  if (process.env.NODE_ENV === "production") return NextResponse.json({ error: "Not found" }, { status: 404 });
  const db = await prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false);
  return NextResponse.json({ ok: db, service: "site", db }, { status: db ? 200 : 503 });
}
