import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { normalizeContent } from "@/lib/doc-content";
import { takePreview } from "@/lib/render/ephemeral";
import { inlineImage, inlineSigners } from "@/lib/render/inline-images";
import { verifyRenderToken } from "@/lib/render/token";
import { sheetLayoutFor } from "@/lib/sheet-designs";
import { RenderDocumentClient as RenderDocument, RenderWarrantClient as RenderWarrant } from "@/components/render/RenderClient";

export const dynamic = "force-dynamic";

// Страница рендера.
export default async function RenderPage({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string; id: string }>;
  searchParams: Promise<{ t?: string }>;
}) {
  const { kind, id } = await params;
  const { t } = await searchParams;
  if ((kind !== "document" && kind !== "warrant" && kind !== "preview") || !verifyRenderToken(kind, id, t)) notFound();
  const settings = await prisma.setting.findUnique({ where: { id: "main" } });
  const stateName = settings?.stateName ?? "ШТАТ САН-АНДРЕАС";

  if (kind === "preview") {
    const payload = takePreview(id);
    if (!payload) notFound();
    if (payload.type === "warrant") {
      const warrant = { ...payload.warrant, issuerSignature: await inlineImage(payload.warrant.issuerSignature as string | null) };
      return <RenderWarrant warrant={warrant as never} />;
    }
    return (
      <RenderDocument
        content={await inlineSigners(payload.content)}
        style={payload.style}
        stateName={stateName}
        placeholders={payload.placeholders}
        compact={payload.compact}
        showCase={payload.showCase}
        backgroundOnly={payload.backgroundOnly}
        layout={await sheetLayoutFor(payload.style)}
        voided={payload.voided}
        honorable={payload.honorable}
        honorableSeal={(await inlineImage(payload.honorableSeal)) ?? null}
        documentNumber={payload.documentNumber}
      />
    );
  }

  if (kind === "document") {
    const doc = await prisma.document.findUnique({ where: { id } });
    if (!doc) notFound();
    const owner = await prisma.profile.findUnique({ where: { userId: doc.ownerId } });
    const content = normalizeContent(doc.content || "{}", { title: doc.title, caseNumber: doc.caseTitle || "" });
    return (
      <RenderDocument
        content={await inlineSigners(content)}
        style={doc.style}
        layout={await sheetLayoutFor(doc.style)}
        stateName={stateName}
        placeholders
        voided={Boolean(doc.voidedAt)}
        honorable={Boolean(owner?.honorable)}
        honorableSeal={(await inlineImage(owner?.honorableSeal ?? null)) ?? null}
        documentNumber={doc.documentNumber}
      />
    );
  }

  const warrant = await prisma.warrant.findUnique({ where: { id } });
  if (!warrant) notFound();
  return (
    <RenderWarrant
      warrant={{
        ...warrant,
        issuerSignature: (await inlineImage(warrant.issuerSignature)) ?? null,
        expiresAt: warrant.expiresAt?.toISOString() ?? null,
        executedAt: warrant.executedAt?.toISOString() ?? null,
        createdAt: warrant.createdAt.toISOString(),
        case: warrant.caseId ? { number: warrant.caseTitle, title: warrant.caseTitle } : null,
      }}
    />
  );
}
