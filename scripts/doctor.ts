import { existsSync, readFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

const root = process.cwd();
const problems: string[] = [];
const warnings: string[] = [];
const ok: string[] = [];

const WORKSPACES = ["shared", "parser", "core", "notifications", "db"];

function checkNode(): void {
  const major = Number(process.versions.node.split(".")[0]);
  if (major < 22) {
    problems.push(`Node ${process.versions.node}: нужен 22 или новее (используется встроенный fs.glob)`);
  } else {
    ok.push(`Node ${process.versions.node}`);
  }
}

async function checkWorkspaceLinks(): Promise<void> {
  const linked = existsSync(join(root, "node_modules", "@court"))
    ? await readdir(join(root, "node_modules", "@court"))
    : [];

  const missing = WORKSPACES.filter((w) => !linked.includes(w));
  if (missing.length > 0) {
    problems.push(
      `Не связаны пакеты монорепо: ${missing.join(", ")}. Выполните npm install в корне проекта`,
    );
  } else {
    ok.push(`Пакеты монорепо связаны (${linked.length})`);
  }
}

function checkStaleBuild(): void {
  const stale = WORKSPACES.filter((w) => existsSync(join(root, "packages", w, "dist")));
  if (stale.length > 0) {
    warnings.push(
      `Найдены каталоги сборки: ${stale.join(", ")}. В dev они игнорируются ` +
        `(--conditions=development), но если что-то ведёт себя странно — npm run clean`,
    );
  }
}

// Chromium для рендера.
async function checkRenderBrowser(): Promise<void> {
  if (process.env.RENDER_BROWSER_WS || process.env.RENDER_CHROMIUM_PATH) return;
  try {
    const { chromium } = (await import("playwright")) as typeof import("playwright");
    const executable = chromium.executablePath();
    if (existsSync(executable)) ok.push("Браузер рендера листов на месте");
    else
      warnings.push(
        `Браузер рендера листов не скачан (ожидается ${executable}) — сайт не сможет рисовать акты и ордера. ` +
          "Выполните: npx playwright install chromium (Linux: --with-deps)",
      );
  } catch {
    // Playwright не установлен.
  }
}

function checkEnv(): void {
  if (!existsSync(join(root, ".env"))) {
    problems.push("Нет файла .env. Скопируйте: cp .env.example .env");
    return;
  }

  const content = readFileSync(join(root, ".env"), "utf8");
  const values = new Map<string, string>();
  for (const line of content.split("\n")) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (match?.[1]) values.set(match[1], (match[2] ?? "").trim());
  }

  const required = ["DISCORD_BOT_TOKEN", "DISCORD_CLIENT_ID", "DATABASE_URL", "REDIS_URL"];
  const missing = required.filter((key) => !values.get(key));

  if (missing.length > 0) problems.push(`Не заполнены переменные: ${missing.join(", ")}`);
  else ok.push("Обязательные переменные заполнены");

  const optional = ["SESSION_SECRET", "DISCORD_CLIENT_SECRET", "OAUTH_REDIRECT_URI"];
  const empty = optional.filter((key) => !values.get(key));
  if (empty.length > 0) {
    warnings.push(
      `Не заполнены (нужны только веб-панели и сайту, боту и воркеру не мешают): ${empty.join(", ")}`,
    );
  }

  const retired = ["ENCRYPTION_KEY", "PARSER_HTTP_TIMEOUT_MS"].filter((key) => values.get(key));
  if (retired.length > 0) {
    warnings.push(`Больше не используются, их можно удалить из .env: ${retired.join(", ")}`);
  }
}

function checkPrismaClient(): void {
  const generated = existsSync(join(root, "packages", "db", "src", "generated", "client.ts"));
  if (!generated) {
    problems.push("Клиент Prisma не сгенерирован. Выполните npm run db:generate");
  } else {
    ok.push("Клиент Prisma сгенерирован");
  }
}

async function main(): Promise<void> {
  checkNode();
  await checkWorkspaceLinks();
  checkStaleBuild();
  checkEnv();
  await checkRenderBrowser();
  checkPrismaClient();

  for (const line of ok) console.log(`  ok      ${line}`);
  for (const line of warnings) console.log(`  внимание ${line}`);
  for (const line of problems) console.log(`  ОШИБКА  ${line}`);

  console.log(
    problems.length === 0
      ? "\nОкружение в порядке, можно запускать npm run dev:bot и npm run dev:worker"
      : `\nНужно исправить пунктов: ${problems.length}`,
  );

  process.exitCode = problems.length > 0 ? 1 : 0;
}

void main();
