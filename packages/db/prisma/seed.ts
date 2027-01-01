import "dotenv/config";
import { DEFAULT_DOCUMENT_TYPES } from "@court/core";
import { getPrisma } from "../src/client";
import { seedServerDefaults } from "../src/seed-defaults";
import type { Prisma } from "../src/generated/client";

// Сиды справочников.
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error(
    "DATABASE_URL не задан. Проверьте файл .env в корне проекта (см. .env.example).",
  );
}

const prisma = getPrisma(connectionString);

async function seedGlobalDocumentTypes(): Promise<void> {
  const types = [
    ...DEFAULT_DOCUMENT_TYPES,
    {
      key: "other",
      name: "Иной документ",
      priority: 1_000,
      patterns: [],
      startsDeadline: false,
      closesDeadline: false,
    },
  ];

  for (const type of types) {
    const existing = await prisma.documentType.findFirst({
      where: { serverId: null, key: type.key },
      select: { id: true },
    });
    if (existing) continue;

    await prisma.documentType.create({
      data: {
        serverId: null,
        key: type.key,
        name: type.name,
        priority: type.priority,
        patterns: type.patterns as unknown as Prisma.InputJsonValue,
        startsDeadline: type.startsDeadline,
        closesDeadline: type.closesDeadline,
        isSystem: true,
      },
    });
  }
}

async function main(): Promise<void> {
  await seedGlobalDocumentTypes();

  const servers = await prisma.server.findMany({
    where: { deletedAt: null },
    select: { id: true },
  });
  for (const server of servers) await seedServerDefaults(prisma, server.id);

  console.log(
    `Сиды применены: типов документов ${DEFAULT_DOCUMENT_TYPES.length + 1}, серверов обработано ${servers.length}`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
