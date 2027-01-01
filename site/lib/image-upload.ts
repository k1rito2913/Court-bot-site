// Проверка загружаемых картинок.
export type RasterMime = "image/png" | "image/jpeg" | "image/webp";

export const RASTER_EXTENSIONS: Readonly<Record<RasterMime, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

export function sniffImageType(bytes: Uint8Array): RasterMime | null {
  const at = (offset: number, ...values: number[]) => values.every((value, index) => bytes[offset + index] === value);
  if (bytes.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (bytes.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (bytes.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

const SVG_NAME = /\.svgz?$/i;

export type ImageCheck = { ok: true; mime: RasterMime; ext: string } | { ok: false; error: string };

export function checkImageUpload(file: { name?: string | null; type?: string | null }, bytes: Uint8Array): ImageCheck {
  const declared = String(file.type || "").toLowerCase().split(";")[0].trim();
  if (SVG_NAME.test(String(file.name || "")) || declared.includes("svg")) {
    return { ok: false, error: "Файлы SVG не принимаются: загрузите PNG, JPEG или WebP" };
  }
  const actual = sniffImageType(bytes);
  if (!actual) return { ok: false, error: "Неподдерживаемый формат изображения: загрузите PNG, JPEG или WebP" };
  const generic = !declared || declared === "application/octet-stream";
  if (!generic && declared !== actual && !(declared === "image/jpg" && actual === "image/jpeg")) {
    return { ok: false, error: "Тип файла не совпадает с его содержимым" };
  }
  return { ok: true, mime: actual, ext: RASTER_EXTENSIONS[actual] };
}
