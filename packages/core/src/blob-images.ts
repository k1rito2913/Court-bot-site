// Картинки как blob:.
const LIMIT = 200;
const cache = new Map<string, string>();

function decode(dataUrl: string): Blob | null {
  const comma = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:") || comma < 0) return null;
  const meta = dataUrl.slice(5, comma);
  const payload = dataUrl.slice(comma + 1);
  const type = meta.split(";")[0] || "application/octet-stream";
  try {
    if (meta.split(";").includes("base64")) {
      const binary = atob(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return new Blob([bytes], { type });
    }
    return new Blob([decodeURIComponent(payload)], { type });
  } catch {
    return null;
  }
}

export function blobImageUrl(src: string): string {
  if (!src.startsWith("data:") || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return src;
  const known = cache.get(src);
  if (known) {
    cache.delete(src);
    cache.set(src, known);
    return known;
  }
  const blob = decode(src);
  if (!blob) return src;
  const url = URL.createObjectURL(blob);
  cache.set(src, url);
  while (cache.size > LIMIT) {
    const [oldest, oldUrl] = cache.entries().next().value as [string, string];
    cache.delete(oldest);
    URL.revokeObjectURL(oldUrl);
  }
  return url;
}

export function withBlobImages<T extends { src: string }>(items: T[]): T[] {
  return items.map((item) => ({ ...item, src: blobImageUrl(item.src) }));
}
