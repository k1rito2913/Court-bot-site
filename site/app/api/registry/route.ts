import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { apiRoute, parseQuery } from "@/lib/api";
import { registryVisibility } from "@/lib/documents";
import { prisma } from "@/lib/prisma";
import { effectiveWarrantStatus } from "@/lib/warrants";
import { oneOf, pageQuery, pageResult, skipTake, text } from "@/lib/validation";

export const dynamic = "force-dynamic";

// Реестр.
const listQuery = pageQuery.extend({
  q: text(120).optional(),
  kind: oneOf(["all", "acts", "warrants"] as const, "all"),
});

type Row = {
  kind: "act" | "warrant";
  id: string;
  code: string | null;
  title: string;
  number: string | null;
  meta: string;
  status: string | null;
  href: string;
  createdAt: Date;
};

export const GET = apiRoute(async (req) => {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const query = parseQuery(req, listQuery);
  const q = (query.q ?? "").trim();
  const like = q ? { contains: q, mode: "insensitive" as const } : null;
  const { skip, take } = skipTake(query);
  const reach = skip + take;

  const documentWhere = {
    AND: [
      registryVisibility(g.viewer),
      ...(like ? [{ OR: [{ documentCode: like }, { title: like }, { documentNumber: like }, { caseTitle: like }, { ownerName: like }] }] : []),
    ],
  };
  const warrantWhere = like ? { OR: [{ number: like }, { subject: like }, { location: like }] } : {};

  const wantActs = query.kind !== "warrants";
  const wantWarrants = query.kind !== "acts";

  const [acts, actsTotal] = wantActs
    ? await prisma.$transaction([
        prisma.document.findMany({
          where: documentWhere,
          orderBy: { createdAt: "desc" },
          take: reach,
          select: {
            id: true,
            seq: true,
            title: true,
            documentCode: true,
            documentNumber: true,
            caseTitle: true,
            ownerName: true,
            voidedAt: true,
            createdAt: true,
          },
        }),
        prisma.document.count({ where: documentWhere }),
      ])
    : [[], 0];
  const [warrants, warrantsTotal] = wantWarrants
    ? await prisma.$transaction([
        prisma.warrant.findMany({
          where: warrantWhere,
          orderBy: { createdAt: "desc" },
          take: reach,
          select: { id: true, number: true, subject: true, type: true, status: true, expiresAt: true, caseTitle: true, issuedBy: true, createdAt: true },
        }),
        prisma.warrant.count({ where: warrantWhere }),
      ])
    : [[], 0];

  const rows: Row[] = [
    ...acts.map((d) => ({
      kind: "act" as const,
      id: d.id,
      code: d.documentCode,
      title: d.title,
      number: d.documentNumber,
      meta: [d.documentNumber || "без номера", d.caseTitle || "вне обращения", d.ownerName].filter(Boolean).join(" · "),
      status: d.voidedAt ? "VOIDED" : null,
      href: `/docflow/act/${d.seq}`,
      createdAt: d.createdAt,
    })),
    ...warrants.map((w) => ({
      kind: "warrant" as const,
      id: w.id,
      code: w.number,
      title: w.subject,
      number: w.number,
      meta: [w.type, w.caseTitle || "вне обращения", w.issuedBy || "суд"].filter(Boolean).join(" · "),
      status: effectiveWarrantStatus(w),
      href: `/warrants/${w.id}`,
      createdAt: w.createdAt,
    })),
  ]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(skip, reach);

  return NextResponse.json({ ...pageResult(rows, actsTotal + warrantsTotal, query), acts: actsTotal, warrants: warrantsTotal });
});
