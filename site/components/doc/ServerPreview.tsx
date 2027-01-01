"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import { createPortal } from "react-dom";
import { withBlobImages } from "@court/core/blob-images";

// Превью документа.
export type RenderedPage = { id: string; page: number; width: number; height: number };
export type PreviewImage = { id?: string; src: string; page: number; width: number; height: number };

export const storedImages = (pages: RenderedPage[]): PreviewImage[] => pages.map((page) => ({ ...page, src: `/api/images/${page.id}` }));

export async function downloadPages(images: PreviewImage[], fileName = "document") {
  for (const [index, image] of images.entries()) {
    const link = document.createElement("a");
    if (image.id) {
      link.href = `/api/images/${image.id}?download=1`;
    } else {
      link.href = image.src;
      link.download = `${fileName}${images.length > 1 ? `-${index + 1}` : ""}.jpeg`;
    }
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    if (index < images.length - 1) await new Promise((resolve) => setTimeout(resolve, 400));
  }
}

async function openInNewTab(image: PreviewImage) {
  const img = new Image();

  img.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.drawImage(img, 0, 0);

    canvas.toBlob((blob) => {
      if (!blob) return;

      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");

    }, "image/jpeg");
  };

  img.onerror = () => {
    console.error("Не удалось загрузить изображение:", image.src);
  };

  img.src = image.src;
}

async function copyImage(image: PreviewImage) {
  if (!navigator.clipboard || typeof ClipboardItem === "undefined") throw new Error("Браузер не поддерживает копирование картинок");
  const png = new Promise<Blob>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return reject(new Error("Не удалось подготовить картинку"));
      ctx.drawImage(img, 0, 0);
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Не удалось подготовить картинку"))), "image/png");
    };
    img.onerror = () => reject(new Error("Не удалось загрузить картинку"));
    img.src = image.src;
  });
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

function preload(src: string): Promise<void> {
  const img = new Image();
  img.src = src;
  return img.decode().catch(() => undefined);
}

function Spinner() {
  return (
    <svg width="40" height="40" viewBox="0 0 40 40" fill="none" aria-hidden className="spinner">
      <path d="M20 4a16 16 0 0 0 0 32" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export default function ServerPreview({
  images: given,
  fileName = "document",
  download = true,
  loading = false,
  bare = false,
}: {
  images: PreviewImage[];
  fileName?: string;
  download?: boolean;
  loading?: boolean;
  bare?: boolean;
}) {
  const images = useMemo(() => withBlobImages(given), [given]);
  const [menu, setMenu] = useState<{ x: number; y: number; image: PreviewImage } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const openMenu = (event: React.MouseEvent, image: PreviewImage) => {
    event.preventDefault();
    setMenu({ x: event.clientX, y: event.clientY, image });
  };
  const [shown, setShown] = useState<PreviewImage[]>(images);
  const incoming = useRef(images);

  useEffect(() => {
    incoming.current = images;
  });

  const sources = useMemo(() => images.map((image) => image.src).join("|"), [images]);
  const shownSources = shown.map((image) => image.src).join("|");

  useEffect(() => {
    let cancelled = false;
    const next = incoming.current;
    void Promise.all(next.map((image) => preload(image.src))).then(() => {
      if (!cancelled) setShown(next);
    });
    return () => {
      cancelled = true;
    };
  }, [sources]);

  const busy = loading || sources !== shownSources;

  useEffect(() => {
    if (!menu) return;
    const openedAt = Date.now();
    const close = (event: Event) => {
      if (event instanceof MouseEvent && menuRef.current?.contains(event.target as Node)) return;
      if (event.type === "scroll" && Date.now() - openedAt < 150) return;
      setMenu(null);
    };
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setMenu(null);
    document.addEventListener("mousedown", close);
    document.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const menuNode = menu && (
        <div
          ref={menuRef}
          role="menu"
          className="dropdown-menu sheet-menu"
          style={{ position: "fixed", left: menu.x, top: menu.y }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const image = menu.image;
              setMenu(null);
              openInNewTab(image);
            }}
          >
            Открыть в новой вкладке
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenu(null);
              void downloadPages(shown, fileName);
            }}
          >
            {shown.length > 1 ? "Скачать всё" : "Скачать"}
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const image = menu.image;
              setMenu(null);
              copyImage(image).then(
                () => toast("Скопировано", "ok"),
                (e) => toast(e instanceof Error && e.message ? e.message : "Не удалось скопировать", "error"),
              );
            }}
          >
            Скопировать
          </button>
        </div>
  );

  if (bare) {
    return (
      <>
        {shown.length === 0 && (
          <div
            role="status"
            aria-label="Документ рисуется"
            className="sheet-placeholder"
          >
            <Spinner />
          </div>
        )}

        {shown.map((image, index) => (
          <div key={index} className="relative w-full">
            <span>
              <div className="relative w-full">
                <img
                  src={image.src}
                  alt="Лист документа"
                  onContextMenu={(e) => openMenu(e, image)}
                  className="sheet-page"
                />

                {busy && (
                  <div className="sheet-busy">
                    <Spinner />
                  </div>
                )}
              </div>
            </span>
          </div>
        ))}

        {download && shown.length > 0 && (
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className="btn btn-secondary sheet-download"
              onClick={() => void downloadPages(shown, fileName)}
            >
              {shown.length > 1 ? "Скачать всё" : "Скачать"}
            </button>
          </div>
        )}

        {typeof document !== "undefined" && menuNode
          ? createPortal(menuNode, document.body)
          : null}
      </>
    );
  }

  return (
    <div className="relative w-full space-y-2">
      {shown.length === 0 && (
        <div
          role="status"
          aria-label="Документ рисуется"
          className="sheet-placeholder"
        >
          <Spinner />
        </div>
      )}

      {shown.map((image, index) => (

        <div
          key={index}
          className="relative w-full"
        >
          <img
            src={image.src}
            alt="Лист документа"
            onContextMenu={(e) => openMenu(e, image)}
            className="sheet-page"
          />

          {busy && (
            <div className="sheet-busy">
              <Spinner />
            </div>
          )}
        </div>
      ))}

      {download && shown.length > 0 && (
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            className="btn btn-secondary sheet-download"
            onClick={() => void downloadPages(shown, fileName)}
          >
            {shown.length > 1 ? "Скачать всё" : "Скачать"}
          </button>
        </div>
      )}

      {typeof document !== "undefined" && menuNode
        ? createPortal(menuNode, document.body)
        : null}
    </div>
  );
}
