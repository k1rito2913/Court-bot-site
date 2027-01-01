import { NextResponse } from "next/server";
import { z } from "zod";
import { guardApi, type Viewer } from "@/lib/access";
import { ApiError, apiRoute, parseBody } from "@/lib/api";
import { MAX_CONTENT_LENGTH, normalizeContent } from "@/lib/doc-content";
import { withVerifiedSigners, signatureForName } from "@/lib/document-signers";
import { canUseDocumentStyle, normalizeStyleRef } from "@/lib/document-styles";
import { registryVisibility } from "@/lib/documents";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rate-limit";
import { shootPages } from "@/lib/render/browser";
import { dropPreview, putPreview, type PreviewPayload } from "@/lib/render/ephemeral";
import { renderToken, verifyRenderToken } from "@/lib/render/token";

export const dynamic = "force-dynamic";

// Подписи и печати ставит сервер.
const body = z.object({
  kind: z.enum(["document", "warrant"]).default("document"),
  content: z.string().max(MAX_CONTENT_LENGTH, "Документ слишком большой").optional(),
  style: z.string().max(40).optional(),
  placeholders: z.boolean().optional(),
  compact: z.boolean().optional(),
  showCase: z.boolean().optional(),
  backgroundOnly: z.boolean().optional(),
  documentId: z.string().uuid().nullable().optional(),
  purpose: z.enum(["draft", "notice"]).default("draft"),
  warrant: z.record(z.string(), z.unknown()).optional(),
});

type Stamps = Pick<
  Extract<PreviewPayload, { type: "document" }>,
  "voided" | "filed" | "filedBy" | "honorable" | "honorableSeal" | "documentNumber"
>;

const NO_STAMPS: Stamps = { voided: false, filed: false, filedBy: null, honorable: false, honorableSeal: null, documentNumber: null };

async function stampsFor(viewer: Viewer, documentId: string | null | undefined, purpose: "draft" | "notice"): Promise<Stamps> {
  if (documentId) {
    const doc = await prisma.document.findFirst({
      where: { id: documentId, ...registryVisibility(viewer) },
      select: { ownerId: true, voidedAt: true, documentNumber: true, filedBy: true },
    });
    if (!doc) throw new ApiError("Документ не найден", 404);
    const owner = await prisma.profile.findUnique({ where: { userId: doc.ownerId }, select: { honorable: true, honorableSeal: true } });
    return {
      voided: Boolean(doc.voidedAt),
      filed: Boolean(doc.documentNumber),
      filedBy: doc.filedBy ?? null,
      honorable: Boolean(owner?.honorable),
      honorableSeal: owner?.honorable ? (owner.honorableSeal ?? null) : null,
      documentNumber: doc.documentNumber ?? null,
    };
  }
  if (purpose === "notice") return NO_STAMPS;
  const honorable = Boolean(viewer.profile.honorable);
  return { ...NO_STAMPS, honorable, honorableSeal: honorable ? viewer.profile.honorableSeal : null };
}

function withoutSignatureImages(raw: string): string {
  const content = normalizeContent(raw || "{}");
  const signers = content.signers.map((signer) => {
    const copy = { ...signer };
    delete copy.signatureImage;
    return copy;
  });
  return JSON.stringify({ ...content, signers });
}

// Временный рендер.
export const POST = apiRoute(async (req) => {
  const internal = verifyRenderToken("preview", "internal", req.headers.get("x-render-key"));
  let viewer: Viewer | null = null;
  if (!internal) {
    const g = await guardApi("judge");
    if (g.response) return g.response;
    viewer = g.viewer;
    const limited = rateLimit(req, "render", `preview:${viewer.userId}`);
    if (limited) return limited;
  }
  const input = await parseBody(req, body);

  let payload: PreviewPayload;
  if (input.kind === "warrant") {
    if (!input.warrant) throw new ApiError("Нет данных ордера", 400);
    const issuedBy = typeof input.warrant.issuedBy === "string" ? input.warrant.issuedBy : "";
    const issuerSignature = viewer && issuedBy.trim() ? await signatureForName(viewer, issuedBy) : null;
    payload = { type: "warrant", warrant: { ...input.warrant, issuerSignature } };
  } else {
    const style = normalizeStyleRef(input.style);
    if (viewer && !canUseDocumentStyle(viewer.legacyRole, style)) {
      throw new ApiError("Это оформление вам недоступно: Федеральный судья использует только оформления Федерального суда.", 403);
    }
    const raw = input.content ?? "{}";
    const content = viewer ? await withVerifiedSigners(viewer, raw) : withoutSignatureImages(raw);
    const stamps = viewer ? await stampsFor(viewer, input.documentId, input.purpose ?? "draft") : NO_STAMPS;
    payload = {
      type: "document",
      content: normalizeContent(content),
      style,
      placeholders: Boolean(input.placeholders),
      compact: Boolean(input.compact),
      showCase: Boolean(input.showCase),
      backgroundOnly: Boolean(input.backgroundOnly),
      ...stamps,
    };
  }

  const id = putPreview(payload);
  try {
    const shots = await shootPages(`/render/preview/${id}?t=${encodeURIComponent(renderToken("preview", id))}`);
    return NextResponse.json({
      pages: shots.map((shot) => ({ src: `data:image/jpeg;base64,${shot.bytes.toString("base64")}`, width: shot.width, height: shot.height })),
    });
  } finally {
    dropPreview(id);
  }
});
