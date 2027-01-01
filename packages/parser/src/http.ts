import { lookup as lookupCallback, type LookupAddress, type LookupOptions } from "node:dns";
import { lookup } from "node:dns/promises";
import net from "node:net";
import ipaddr from "ipaddr.js";
import { Agent, fetch as pinnedFetch } from "undici";
import { TransientError, PermanentError, type Logger } from "@court/shared";

export interface HttpClientOptions {
  timeoutMs: number;
  maxRetries: number;
  retryBaseDelayMs: number;
  userAgent: string;
  minRequestIntervalMs: number;
  logger?: Logger;
}

export interface HttpResponse {
  status: number;
  body: string;
  finalUrl: string;
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504, 522, 524]);

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const MAX_REDIRECTS = 5;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

interface BodyReader {
  read(): Promise<{ done: true; value?: undefined } | { done: false; value: Uint8Array }>;
  cancel(): Promise<void>;
  releaseLock(): void;
}

async function readResponseBody(res: { body: { getReader(): BodyReader } | null }, maxBytes: number, url: string): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new PermanentError(`Ответ слишком большой (лимит ${maxBytes} байт): ${url}`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return decoder.decode(concatChunks(chunks, total));
}

function concatChunks(chunks: Uint8Array[], total: number): Uint8Array {
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

// Защита от SSRF.
export function isPrivateIp(address: string): boolean {
  if (!ipaddr.isValid(address)) return true;
  try {
    return ipaddr.parse(address).range() !== "unicast";
  } catch {
    return true;
  }
}

const PRIVATE_ADDRESS = "EPRIVATEADDRESS";

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

// Защита от DNS rebinding.
export function publicOnlyLookup(hostname: string, options: LookupOptions, callback: LookupCallback): void {
  lookupCallback(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) {
      callback(err, "");
      return;
    }
    const list = addresses as LookupAddress[];
    if (!list.length || list.some((record) => isPrivateIp(record.address))) {
      const refused: NodeJS.ErrnoException = new Error(`Домен ${hostname} указывает на локальный или закрытый адрес`);
      refused.code = PRIVATE_ADDRESS;
      callback(refused, "");
      return;
    }
    if (options.all) callback(null, list);
    else callback(null, list[0]!.address, list[0]!.family);
  });
}

const publicOnlyAgent = new Agent({ connect: { lookup: publicOnlyLookup } });

function isPrivateAddressRefusal(err: unknown): boolean {
  for (let current: unknown = err, depth = 0; current && depth < 5; depth++) {
    if ((current as { code?: unknown }).code === PRIVATE_ADDRESS) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

// Только публичные адреса.
export async function assertPublicHttpUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new PermanentError(`Некорректный URL: ${raw}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new PermanentError(`Недопустимый протокол URL: ${url.protocol}`);
  }
  if (url.username || url.password) {
    throw new PermanentError("URL не должен содержать логин или пароль");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw new PermanentError("Запросы к локальным адресам запрещены");
  }
  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) throw new PermanentError("Запросы к локальным адресам запрещены");
    return url;
  }
  const records = await lookup(hostname, { all: true, verbatim: true }).catch((err) => {
    throw new TransientError(`Не удалось определить адрес ${hostname}`, { cause: err instanceof Error ? err.message : String(err) });
  });
  if (records.length === 0 || records.some((record) => isPrivateIp(record.address))) {
    throw new PermanentError("Домен указывает на локальный или закрытый адрес");
  }
  return url;
}

// HTTP-клиент парсера.
export class HttpClient {
  private lastRequestAt = 0;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: HttpClientOptions) {}

  async get(url: string): Promise<HttpResponse> {
    const run = this.chain.then(
      () => this.throttledGet(url),
      () => this.throttledGet(url),
    );
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async throttledGet(url: string): Promise<HttpResponse> {
    const wait = this.lastRequestAt + this.options.minRequestIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.lastRequestAt = Date.now();
    return this.getWithRetry(url);
  }

  private async getWithRetry(url: string): Promise<HttpResponse> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.options.maxRetries; attempt++) {
      if (attempt > 0) {
        const delay =
          this.options.retryBaseDelayMs * 2 ** (attempt - 1) +
          Math.floor(Math.random() * this.options.retryBaseDelayMs);
        this.options.logger?.debug({ url, attempt, delay }, "Повтор HTTP-запроса");
        await sleep(delay);
      }

      try {
        return await this.performGet(url);
      } catch (err) {
        if (err instanceof PermanentError) throw err;
        lastError = err;
      }
    }

    throw new TransientError(
      `Запрос не удался после ${this.options.maxRetries + 1} попыток: ${url}`,
      { cause: lastError instanceof Error ? lastError.message : String(lastError) },
    );
  }

  private async performGet(url: string): Promise<HttpResponse> {
    let current = (await assertPublicHttpUrl(url)).toString();

    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      let res: Awaited<ReturnType<typeof pinnedFetch>>;
      try {
        res = await pinnedFetch(current, {
          method: "GET",
          redirect: "manual",
          dispatcher: publicOnlyAgent,
          signal: AbortSignal.timeout(this.options.timeoutMs),
          headers: {
            "user-agent": this.options.userAgent,
            accept: "text/html,application/xhtml+xml",
            "accept-language": "ru,en;q=0.8",
          },
        });
      } catch (err) {
        if (isPrivateAddressRefusal(err)) {
          throw new PermanentError(`Домен указывает на локальный или закрытый адрес: ${current}`);
        }
        throw new TransientError(`Сетевая ошибка при запросе ${current}`, {
          cause: err instanceof Error ? err.message : String(err),
        });
      }

      if ([301, 302, 303, 307, 308].includes(res.status)) {
        await res.body?.cancel().catch(() => undefined);
        const location = res.headers.get("location");
        if (!location) throw new PermanentError(`HTTP ${res.status}: редирект без Location`);
        if (redirects === MAX_REDIRECTS) throw new PermanentError(`Слишком много редиректов: ${url}`);
        current = (await assertPublicHttpUrl(new URL(location, current).toString())).toString();
        continue;
      }

      if (res.status >= 400) await res.body?.cancel().catch(() => undefined);

      if (res.status === 429) {
        const retryAfter = Number(res.headers.get("retry-after"));
        if (Number.isFinite(retryAfter) && retryAfter > 0) {
          await sleep(Math.min(retryAfter, 60) * 1_000);
        }
        throw new TransientError(`Rate limit (429): ${url}`);
      }

      if (RETRYABLE_STATUS.has(res.status)) {
        throw new TransientError(`HTTP ${res.status}: ${url}`);
      }

      if (res.status >= 400) {
        throw new PermanentError(`HTTP ${res.status}: ${url}`);
      }

      const body = await readResponseBody(res, MAX_RESPONSE_BYTES, current);
      if (!body.trim()) {
        throw new TransientError(`Пустой ответ при HTTP ${res.status}: ${url}`);
      }

      return { status: res.status, body, finalUrl: current };
    }

    throw new PermanentError(`Слишком много редиректов: ${url}`);
  }
}
