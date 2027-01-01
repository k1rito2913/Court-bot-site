import { prisma } from "@/lib/prisma";
import { readUploadFile } from "@/lib/uploads";
import { signatureIdFromUrl } from "@/lib/user-signatures";

// Картинки в бланк как data:.
const cache = new Map<string, string | null>();

export async function inlineImage(url: string | null | undefined): Promise<string | null | undefined> {
  if (!url || url.startsWith("data:") || url.startsWith("/assets/")) return url;
  if (cache.has(url)) return cache.get(url) ?? url;

  let inlined: string | null = null;
  const signatureId = signatureIdFromUrl(url);
  if (signatureId) {
    const row = await prisma.userSignature.findUnique({ where: { id: signatureId }, select: { data: true, mimeType: true } });
    if (row) inlined = `data:${row.mimeType};base64,${row.data}`;
  } else {
    const upload = url.match(/^\/(?:api\/)?uploads\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/);
    if (upload) {
      const file = await readUploadFile(upload[1]!, upload[2]!);
      if (file) inlined = `data:${file.type};base64,${file.body.toString("base64")}`;
    }
  }
  if (cache.size > 200) cache.clear();
  cache.set(url, inlined);
  return inlined ?? url;
}

export async function inlineSigners<T extends { signers?: { signatureImage?: string | null }[] }>(content: T): Promise<T> {
  if (!content.signers?.length) return content;
  const signers = await Promise.all(
    content.signers.map(async (signer) => ({ ...signer, signatureImage: (await inlineImage(signer.signatureImage)) ?? signer.signatureImage })),
  );
  return { ...content, signers };
}
