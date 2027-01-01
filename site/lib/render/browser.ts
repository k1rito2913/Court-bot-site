import type { Browser, BrowserContext } from "playwright";
import { ApiError } from "@/lib/api";

// Серверный браузер для рендера.
let browserPromise: Promise<Browser> | null = null;

// Под root без песочницы.
export function chromiumSandboxEnabled(env: NodeJS.ProcessEnv = process.env, uid: number | null = typeof process.getuid === "function" ? process.getuid() : null): boolean {
  if (env.RENDER_CHROMIUM_SANDBOX === "false") return false;
  if (env.RENDER_CHROMIUM_SANDBOX === "true") return true;
  return uid !== 0;
}

async function launch(): Promise<Browser> {
  const { chromium } = await import("playwright");
  const ws = process.env.RENDER_BROWSER_WS;
  const sandbox = chromiumSandboxEnabled();
  if (ws) {
    const remoteSandbox = process.env.RENDER_CHROMIUM_SANDBOX !== "false";
    return chromium.connect(ws, { headers: { "x-playwright-launch-options": JSON.stringify({ chromiumSandbox: remoteSandbox }) } });
  }
  if (!sandbox) {
    console.warn(
      "[site] Chromium рендера запущен без песочницы (сайт работает под root или RENDER_CHROMIUM_SANDBOX=false). " +
        "Запустите сайт от обычного пользователя или вынесите рендер в отдельный контейнер (RENDER_BROWSER_WS).",
    );
  }
  try {
    return await chromium.launch({
      headless: true,
      executablePath: process.env.RENDER_CHROMIUM_PATH || undefined,
      chromiumSandbox: sandbox,
      args: process.platform === "linux" ? ["--disable-dev-shm-usage"] : [],
    });
  } catch (error) {
    throw explainLaunchFailure(error);
  }
}

export function explainLaunchFailure(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (/Executable doesn't exist|browserType\.launch: .*not found/i.test(message)) {
    return new ApiError(
      "Браузер для рендера листов не установлен (Playwright обновился, а его Chromium не скачан). " +
        "В корне проекта выполните «npx playwright install chromium» (на Linux — с --with-deps) и перезапустите сайт.",
      503,
      "RENDER_BROWSER_MISSING",
    );
  }
  return error instanceof Error ? error : new Error(message);
}

async function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = launch().then((browser) => {
      browser.on("disconnected", () => {
        browserPromise = null;
      });
      return browser;
    });
    browserPromise.catch(() => {
      browserPromise = null;
    });
  }
  return browserPromise;
}

const limit = Math.max(1, Number(process.env.RENDER_CONCURRENCY) || 2);
let active = 0;
const waiting: (() => void)[] = [];

const STATS_WINDOW_MS = 15 * 60_000;
const finished: { at: number; ms: number; failed: boolean }[] = ((globalThis as Record<string, unknown>).__courtRenderStats ??= []) as { at: number; ms: number; failed: boolean }[];

export function renderStats() {
  const since = Date.now() - STATS_WINDOW_MS;
  while (finished.length && finished[0]!.at < since) finished.shift();
  const times = finished.map((item) => item.ms);
  return {
    renders15m: finished.length,
    failed15m: finished.filter((item) => item.failed).length,
    avgMs: times.length ? Math.round(times.reduce((sum, ms) => sum + ms, 0) / times.length) : null,
    maxMs: times.length ? Math.max(...times) : null,
    running: active,
    waiting: waiting.length,
    concurrency: limit,
    lastAt: finished.length ? new Date(finished[finished.length - 1]!.at).toISOString() : null,
  };
}

async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (active >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
  active += 1;
  const startedAt = Date.now();
  let failed = false;
  try {
    return await work();
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    finished.push({ at: Date.now(), ms: Date.now() - startedAt, failed });
    active -= 1;
    waiting.shift()?.();
  }
}

// next dev отдаёт скрипты только localhost.
export const renderBaseUrl = () => (process.env.RENDER_BASE_URL || `http://localhost:${process.env.PORT || 3100}`).replace(/\/+$/, "");

export type Shot = { bytes: Buffer; width: number; height: number };

// Снимок листов.
export async function shootPages(path: string): Promise<Shot[]> {
  return slot(async () => {
    const browser = await getBrowser();
    const scale = Math.min(3, Math.max(1, Number(process.env.RENDER_SCALE) || 2));
    const quality = Math.min(100, Math.max(40, Number(process.env.RENDER_JPEG_QUALITY) || 88));
    const base = new URL(renderBaseUrl());
    let context: BrowserContext | null = null;
    try {
      context = await browser.newContext({ viewport: { width: 1100, height: 1500 }, deviceScaleFactor: scale, colorScheme: "light" });
      await context.route("**/*", (route) => {
        const url = new URL(route.request().url());
        const own = url.protocol === "data:" || url.protocol === "blob:" || url.host === base.host;
        return own ? route.continue() : route.abort();
      });
      const page = await context.newPage();
      await page.goto(`${base.origin}${path}`, { waitUntil: "load", timeout: 30_000 });
      await page.waitForFunction(
        () => (window as unknown as { __RENDER_READY__?: boolean; __RENDER_ERROR__?: string }).__RENDER_READY__ === true || Boolean((window as unknown as { __RENDER_ERROR__?: string }).__RENDER_ERROR__),
        null,
        { timeout: 30_000 },
      );
      const failure = await page.evaluate(() => (window as unknown as { __RENDER_ERROR__?: string }).__RENDER_ERROR__ ?? null);
      if (failure) throw new Error(failure);
      const sheets = await page.$$("[data-render-sheet]");
      if (!sheets.length) throw new Error("На странице рендера нет листов");
      const shots: Shot[] = [];
      for (const sheet of sheets) {
        const box = await sheet.boundingBox();
        const bytes = await sheet.screenshot({ type: "jpeg", quality, animations: "disabled" });
        shots.push({ bytes, width: Math.round((box?.width ?? 0) * scale), height: Math.round((box?.height ?? 0) * scale) });
      }
      return shots;
    } finally {
      await context?.close().catch(() => undefined);
    }
  });
}
