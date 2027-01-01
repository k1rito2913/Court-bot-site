import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { withBlobImages } from "@court/core/blob-images";
import { createPortal } from "react-dom";
import { api } from "../../api/client";
import { useToast } from "../Toast";
import type { SheetContent } from "./sheet";

// Лист акта в панели.
type Page = { src: string; width: number; height: number };

function useSettled<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

async function downloadPages(pages: Page[], fileName = "document") {
  for (const [index, page] of pages.entries()) {
    const link = document.createElement("a");
    link.href = page.src;
    link.download = `${fileName}${pages.length > 1 ? `-${index + 1}` : ""}.jpeg`;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    if (index < pages.length - 1) await new Promise((resolve) => setTimeout(resolve, 400));
  }
}

function toBlob(page: Page, type: string): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return reject(new Error("Не удалось подготовить картинку"));
      ctx.drawImage(img, 0, 0);
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Не удалось подготовить картинку"))), type);
    };
    img.onerror = () => reject(new Error("Не удалось загрузить картинку"));
    img.src = page.src;
  });
}

async function copyImage(page: Page) {
  if (!navigator.clipboard || typeof ClipboardItem === "undefined") throw new Error("Браузер не поддерживает копирование картинок");
  await navigator.clipboard.write([new ClipboardItem({ "image/png": toBlob(page, "image/png") })]);
}

type SheetRequest = { content: SheetContent; style: string; placeholders?: boolean; backgroundOnly?: boolean };

// Запрос листа одной строкой: по ней же лист лежит в кэше.
const sheetRequest = ({ content, style, placeholders = false, backgroundOnly = false }: SheetRequest) =>
  JSON.stringify({ content: JSON.stringify(content), style, placeholders, backgroundOnly });

const renderSheet = (serverId: string, request: string) => api.post<{ pages: Page[] }>(`/api/servers/${serverId}/render/sheet`, JSON.parse(request));

// Открывает лист картинкой в новой вкладке (первую страницу).
export function useOpenSheet(serverId: string) {
  const client = useQueryClient();
  const { notify } = useToast();
  return (options: SheetRequest & { revision?: string }) => {
    // Вкладка открывается сразу по щелчку: позже браузер заблокировал бы её как всплывающее окно.
    const tab = window.open("", "_blank");
    const request = sheetRequest(options);
    client
      .fetchQuery({ queryKey: ["sheet-render", serverId, request, options.revision ?? ""], queryFn: () => renderSheet(serverId, request), staleTime: Infinity })
      .then(({ pages }) => {
        if (!pages[0]) throw new Error("Лист нарисовать не удалось");
        return toBlob(pages[0], "image/jpeg");
      })
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        if (!tab) return void window.open(url, "_blank", "noopener,noreferrer");
        tab.opener = null;
        tab.location.replace(url);
      })
      .catch((err: unknown) => {
        tab?.close();
        notify(err instanceof Error && err.message ? err.message : "Не удалось открыть шаблон", "error");
      });
  };
}

export function Spinner() {
  return (
    <svg width="40" height="40" viewBox="0 0 40 40" fill="none" aria-hidden className="spinner">
      <path d="M20 4a16 16 0 0 0 0 32" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export default function ServerSheet({
  serverId,
  content,
  style,
  placeholders = false,
  backgroundOnly = false,
  firstPageOnly = false,
  framed = false,
  delay = 800,
  revision = "",
}: {
  serverId: string;
  content: SheetContent;
  style: string;
  placeholders?: boolean;
  backgroundOnly?: boolean;
  firstPageOnly?: boolean;
  framed?: boolean;
  delay?: number;
  // Версия своего шаблона листа: после правки в редакторе лист рисуется заново.
  revision?: string;
}) {
  const request = sheetRequest({ content, style, placeholders, backgroundOnly });
  const settled = useSettled(request, delay);
  const sheet = useQuery({
    queryKey: ["sheet-render", serverId, settled, revision],
    queryFn: () => renderSheet(serverId, settled),
    staleTime: Infinity,
    gcTime: 10 * 60_000,
    placeholderData: keepPreviousData,
    retry: 1,
  });
  const { notify } = useToast();
  const [menu, setMenu] = useState<{ x: number; y: number; page: Page } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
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
  const pages = useMemo(() => withBlobImages(sheet.data?.pages ?? []), [sheet.data]);
  const shown = firstPageOnly ? pages.slice(0, 1) : pages;

  if (framed) {
    const busy = sheet.isFetching || request !== settled;
    if (!shown.length) {
      return (
        <div role="status" aria-label={sheet.isError ? "Ошибка загрузки" : "Документ рисуется"} className="sheet-placeholder">
          {sheet.isError ? "Ошибка загрузки" : <Spinner />}
        </div>
      );
    }
    return (
      <>
        {shown.map((page, index) => (
          <div key={index} className="relative w-full">
            <img
              src={page.src}
              alt={`Лист ${index + 1}`}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ x: e.clientX, y: e.clientY, page });
              }}
              className="sheet-page"
              draggable={false}
            />
            {busy && (
              <div className="sheet-busy">
                <Spinner />
              </div>
            )}
          </div>
        ))}

        <div className="mt-2 flex gap-2">
          <button
            type="button"
            className="btn btn-secondary sheet-download"
            onClick={() => void downloadPages(shown)}
          >
            {shown.length > 1 ? "Скачать всё" : "Скачать"}
          </button>
        </div>

        {menu &&
          createPortal(
            <div
              ref={menuRef}
              role="menu"
              className="dropdown-menu sheet-menu font-site"
              style={{ left: menu.x, top: menu.y }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const page = menu.page;
                  setMenu(null);
                  void toBlob(page, "image/jpeg").then((blob) => window.open(URL.createObjectURL(blob), "_blank", "noopener,noreferrer"), () => undefined);
                }}
              >
                Открыть в новой вкладке
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  void downloadPages(shown);
                }}
              >
                {shown.length > 1 ? "Скачать всё" : "Скачать"}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const page = menu.page;
                  setMenu(null);
                  copyImage(page).then(
                    () => notify("Скопировано"),
                    (e) => notify(e instanceof Error && e.message ? e.message : "Не удалось скопировать", "error"),
                  );
                }}
              >
                Скопировать
              </button>
            </div>,
            document.body,
          )}
      </>
    );
  }

  if (!shown.length) {
    return <div className="sheet-paper-empty" aria-busy={sheet.isFetching}>{sheet.isError ? "Ошибка загрузки" : ""}</div>;
  }
  return (
    <div className="flex flex-col items-center gap-4">
      {shown.map((page, index) => (
        <img key={index} src={page.src} width={page.width} height={page.height} alt={`Лист ${index + 1}`} className="sheet-paper" draggable={false} />
      ))}
    </div>
  );
}
