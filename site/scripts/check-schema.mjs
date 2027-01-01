#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const prismaPath = path.join(dir, "..", "..", "packages", "db", "prisma", "schema.prisma");
const migrationsDir = path.join(dir, "..", "..", "packages", "db", "prisma", "migrations");

function readMigrations() {
  return fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(migrationsDir, entry.name, "migration.sql")))
    .map((entry) => entry.name)
    .sort()
    .map((name) => fs.readFileSync(path.join(migrationsDir, name, "migration.sql"), "utf8"))
    .join("\n");
}

const SCALARS = new Set(["String", "Int", "Float", "Boolean", "DateTime", "Json", "Decimal", "BigInt", "Bytes"]);

function readPrismaModels(source) {
  const models = new Map();
  const modelRe = /^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm;
  let match;
  while ((match = modelRe.exec(source))) {
    const [, name, body] = match;
    if (!/@@schema\("site"\)/.test(body)) continue;
    const columns = new Set();
    for (const raw of body.split("\n")) {
      const line = raw.trim();
      if (!line || line.startsWith("//") || line.startsWith("@@")) continue;
      const field = /^(\w+)\s+(\w+)(\[\])?(\?)?/.exec(line);
      if (!field) continue;
      const [, fieldName, type] = field;
      if (!SCALARS.has(type)) continue;
      columns.add(fieldName);
    }
    models.set(name, columns);
  }
  return models;
}

function readSqlTables(source) {
  const tables = new Map();
  const createRe = /CREATE TABLE (?:IF NOT EXISTS )?"site"\."(\w+)"\s*\(([\s\S]*?)\n\);/g;
  let match;
  while ((match = createRe.exec(source))) {
    const [, name, body] = match;
    const columns = new Set();
    for (const raw of body.split("\n")) {
      const column = /^\s*"(\w+)"\s+\S/.exec(raw);
      if (column) columns.add(column[1]);
    }
    tables.set(name, columns);
  }
  const alterRe = /ALTER TABLE "site"\."(\w+)"\s+([^;]+);/g;
  while ((match = alterRe.exec(source))) {
    const [, table, changes] = match;
    for (const [, action, column] of changes.matchAll(/(ADD|DROP) COLUMN (?:IF (?:NOT )?EXISTS )?"(\w+)"/g)) {
      if (action === "ADD") tables.get(table)?.add(column);
      else tables.get(table)?.delete(column);
    }
  }
  const dropRe = /DROP TABLE IF EXISTS "site"\."(\w+)"/g;
  while ((match = dropRe.exec(source))) tables.delete(match[1]);
  return tables;
}

const models = readPrismaModels(fs.readFileSync(prismaPath, "utf8"));
const tables = readSqlTables(readMigrations());
const problems = [];

for (const [model, columns] of models) {
  const sqlColumns = tables.get(model);
  if (!sqlColumns) {
    problems.push(`В миграциях нет таблицы "site"."${model}" — модель есть в schema.prisma`);
    continue;
  }
  for (const column of columns) {
    if (!sqlColumns.has(column)) problems.push(`"site"."${model}": в миграциях нет колонки "${column}" (есть в schema.prisma)`);
  }
}
for (const [table, sqlColumns] of tables) {
  const columns = models.get(table);
  if (!columns) {
    problems.push(`В schema.prisma нет модели ${table} — таблица есть в миграциях`);
    continue;
  }
  for (const column of sqlColumns) {
    if (!columns.has(column)) problems.push(`Модель ${table}: в schema.prisma нет поля ${column} (есть колонка в миграциях)`);
  }
}

if (problems.length) {
  console.error("Схемы разошлись — добавьте миграцию в prisma/migrations или поправьте prisma/schema.prisma:\n");
  for (const problem of problems) console.error(` • ${problem}`);
  process.exit(1);
}
console.log(`Схемы совпадают: ${models.size} таблиц сайта.`);
