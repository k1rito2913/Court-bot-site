import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

// Устаревшие файлы.
const STALE = [
  "apps/bot/src/lib/boards.ts",
  "apps/bot/src/lib/staffBoard.ts",
  "apps/bot/src/embeds/staff.embed.ts",
  "apps/bot/src/embeds/case.embed.ts",
  "apps/bot/src/embeds/workload.embed.ts",
  "apps/bot/src/embeds/notification.embed.ts",
  "apps/bot/src/commands/admin/ParserStatus.ts",
  "apps/bot/src/client/services.js",
  "apps/bot/src/client/services.d.ts",
  "apps/bot/src/client/services.js.map",
  "apps/bot/src/client/services.d.ts.map",
  "apps/bot/src/lib/hearing.js",
  "apps/bot/src/lib/hearing.d.ts",
  "apps/bot/src/lib/hearing.js.map",
  "apps/bot/src/lib/hearing.d.ts.map",
  "apps/api/src/auth/discord-oauth.ts",
  "apps/web/src/components/HearingPanel.tsx",
  "site/app/dashboard",
  "site/app/profile",
  "site/app/admin",
  "site/app/docket/board",
  "site/app/warrants/board",
  "site/app/api/admin",
  "site/app/api/users",
  "site/app/api/signatures/route.ts",
  "site/app/api/documents/sign",
  "site/app/api/documents/[id]/approval",
  "site/app/api/documents/[id]/resubmit",
  "site/lib/signature-hash.ts",
  "site/lib/document-workflow",
  "site/components/doc/StaticPreview.tsx",
  "site/tests/signature-hash.test.ts",
  "site/tests/document-workflow.test.ts",
  "site/app/api/profile/signature",
  "site/app/api/notifications",
  "site/services/NotificationService.ts",
  "site/app/verify",
  "site/app/api/public/verify",
  "site/lib/auth-token.ts",
  "site/prisma",
  "site/prisma.config.ts",
  "site/generated",
  "apps/bot/src/notifications",
  "apps/web/src/pages/Servers.tsx",
  "apps/web/src/pages/Sessions.tsx",
  "apps/web/tailwind.config.js",
  "site/app/documents",
  "site/app/gazette",
  "site/app/judges",
  "site/app/docflow/templates",
  "site/app/api/public/court",
  "site/START.txt",
  "site/.env.example",
  "site/lib/legacy-uploads.ts",
  "packages/db/prisma.config.ts",
  "site/public/assets/appeal-seal.svg",
  "site/public/assets/federal-seal.svg",
  "site/public/assets/supreme-seal.svg",
  "site/public/assets/court-emblem.svg",
  "site/public/assets/court-seal.png",
  "site/components/BackButton.tsx",
  "site/components/ui/Button.tsx",
  "site/components/ui/DocketTable.tsx",
  "site/components/ui/Field.tsx",
  "site/lib/court.ts",
  "round3.patch",
  "round4.patch",
  "apps/api/src/discord.ts",
  "apps/api/src/sync.ts",
  "apps/api/dist/src/discord.js",
  "apps/api/dist/src/discord.d.ts",
  "apps/api/dist/src/sync.js",
  "apps/api/dist/src/sync.d.ts",
  "site/package-lock.json",
  "packages/db/src/generated/models/LoginToken.ts",
  "apps/worker/test/integration.test.ts",
  "apps/worker/dist/test/integration.test.js",
  "site/public/file.svg",
  "site/public/globe.svg",
  "site/public/next.svg",
  "site/public/vercel.svg",
  "site/public/window.svg",
];

// Свежесть сборок.
const BUILDS: { name: string; sources: string; artifact: string; command: string }[] = [
  ...["shared", "parser", "core", "notifications", "db"].map((pkg) => ({
    name: `packages/${pkg}`,
    sources: `packages/${pkg}/src`,
    artifact: `packages/${pkg}/dist/tsconfig.tsbuildinfo`,
    command: "npm run build",
  })),
  ...["api", "bot", "worker"].map((app) => ({
    name: `apps/${app}`,
    sources: `apps/${app}/src`,
    artifact: `apps/${app}/dist/tsconfig.tsbuildinfo`,
    command: "npm run build",
  })),
  { name: "apps/web (панель)", sources: "apps/web/src", artifact: "apps/web/dist/index.html", command: "npm run build:web" },
];

function newest(dir: string): number {
  let latest = 0;
  const walk = (path: string): void => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (entry.name === "generated" || entry.name === "node_modules") continue;
      const full = join(path, entry.name);
      if (entry.isDirectory()) walk(full);
      else latest = Math.max(latest, statSync(full).mtimeMs);
    }
  };
  if (existsSync(dir)) walk(dir);
  return latest;
}

const outdated = BUILDS.filter((build) => {
  const artifact = join(process.cwd(), build.artifact);
  if (!existsSync(artifact)) return false;
  return newest(join(process.cwd(), build.sources)) > statSync(artifact).mtimeMs;
});

for (const build of outdated) {
  console.log(`Сборка устарела: ${build.name} — исходники новее сборки, выполните \`${build.command}\``);
}

const fix = process.argv.includes("--fix");
const found = STALE.filter((path) => existsSync(join(process.cwd(), path)));

if (found.length === 0) {
  console.log("Файлов от прежних версий не найдено.");
  process.exit(outdated.length ? 1 : 0);
}

for (const path of found) {
  if (fix) {
    rmSync(join(process.cwd(), path), { force: true, recursive: true });
    console.log(`Удалён ${path}`);
  } else {
    console.log(`Лишний файл: ${path}`);
  }
}

if (!fix) {
  console.log("\nЗапустите `npm run check:stale -- --fix`, чтобы удалить их.");
  process.exit(1);
}
if (outdated.length) process.exit(1);
