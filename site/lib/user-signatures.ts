export function signatureIdFromUrl(url?: string | null) {
  const match = /^\/api\/signatures\/([0-9a-fA-F-]{36})$/.exec(String(url ?? "").trim());
  return match ? match[1] : null;
}

export function legacySignatureOwner(url?: string | null) {
  const match = /^\/(?:api\/)?uploads\/signatures\/([A-Za-z0-9-]+?)-\d+\.(?:png|jpg|jpeg|webp)$/i.exec(String(url ?? "").trim());
  return match ? match[1] : null;
}
