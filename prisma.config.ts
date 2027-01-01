import "dotenv/config";
import { defineConfig } from "prisma/config";

// Конфиг Prisma.
export default defineConfig({
  schema: "packages/db/prisma/schema.prisma",
  datasource: { url: process.env.DATABASE_URL ?? "" },
  migrations: {
    path: "packages/db/prisma/migrations",
    seed: "tsx packages/db/prisma/seed.ts",
  },
});
