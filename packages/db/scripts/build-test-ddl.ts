import { readFileSync } from "node:fs";
import { join } from "node:path";

const SCHEMA_PATH = join(__dirname, "..", "prisma", "schema.prisma");

const SCALAR_SQL: Record<string, string> = {
  String: "TEXT",
  Int: "INTEGER",
  Boolean: "BOOLEAN",
  DateTime: "TIMESTAMPTZ",
  Json: "JSONB",
  Float: "DOUBLE PRECISION",
  BigInt: "BIGINT",
};

interface Field {
  name: string;
  column: string;
  type: string;
  isArray: boolean;
  optional: boolean;
  isId: boolean;
  isUnique: boolean;
  default: string | null;
  isRelation: boolean;
  relationFields: string[];
  relationRefs: string[];
  relationTarget: string;
  onDelete: string | null;
  dbType: string | null;
}

interface Model {
  name: string;
  table: string;
  fields: Field[];
  uniques: string[][];
  indexes: string[][];
  idFields: string[];
}

function stripComments(source: string): string {
  return source
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, ""))
    .join("\n");
}

function parseSchema(source: string): { models: Model[]; enums: Map<string, string[]> } {
  const clean = stripComments(source);
  const enums = new Map<string, string[]>();
  const models: Model[] = [];

  for (const match of clean.matchAll(/enum\s+(\w+)\s*\{([^}]*)\}/g)) {
    const values = (match[2] ?? "")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => /^\w+$/.test(l));
    enums.set(match[1]!, values);
  }

  for (const match of clean.matchAll(/model\s+(\w+)\s*\{([\s\S]*?)\n\}/g)) {
    const name = match[1]!;
    const body = match[2]!;

    const model: Model = { name, table: name, fields: [], uniques: [], indexes: [], idFields: [] };

    for (const raw of body.split("\n")) {
      const line = raw.trim();
      if (!line) continue;

      const mapMatch = /^@@map\("([^"]+)"\)/.exec(line);
      if (mapMatch) {
        model.table = mapMatch[1]!;
        continue;
      }

      const uniqueMatch = /^@@unique\(\[([^\]]+)\]/.exec(line);
      if (uniqueMatch) {
        model.uniques.push(uniqueMatch[1]!.split(",").map((s) => s.trim()));
        continue;
      }

      const indexMatch = /^@@index\(\[([^\]]+)\]/.exec(line);
      if (indexMatch) {
        model.indexes.push(indexMatch[1]!.split(",").map((s) => s.trim()));
        continue;
      }

      if (line.startsWith("@@")) continue;

      const fieldMatch = /^(\w+)\s+(\w+)(\[\])?(\?)?(.*)$/.exec(line);
      if (!fieldMatch) continue;

      const [, fieldName, type, array, optional, rest = ""] = fieldMatch;

      const columnMatch = /@map\("([^"]+)"\)/.exec(rest);
      const defaultMatch = /@default\(([^)]*(?:\([^)]*\))?[^)]*)\)/.exec(rest);
      const relationMatch = /@relation\(([^]*?)\)\s*$/.exec(rest);
      const fieldsMatch = relationMatch ? /fields:\s*\[([^\]]+)\]/.exec(relationMatch[1]!) : null;
      const refsMatch = relationMatch ? /references:\s*\[([^\]]+)\]/.exec(relationMatch[1]!) : null;
      const onDeleteMatch = relationMatch ? /onDelete:\s*(\w+)/.exec(relationMatch[1]!) : null;
      const dbTypeMatch = /@db\.(\w+)/.exec(rest);

      model.fields.push({
        name: fieldName!,
        column: columnMatch?.[1] ?? fieldName!,
        type: type!,
        isArray: Boolean(array),
        optional: Boolean(optional),
        isId: /@id\b/.test(rest),
        isUnique: /@unique\b/.test(rest),
        default: defaultMatch?.[1]?.trim() ?? null,
        isRelation: Boolean(fieldsMatch),
        relationFields: fieldsMatch ? fieldsMatch[1]!.split(",").map((s) => s.trim()) : [],
        relationRefs: refsMatch ? refsMatch[1]!.split(",").map((s) => s.trim()) : [],
        relationTarget: type!,
        onDelete: onDeleteMatch?.[1] ?? null,
        dbType: dbTypeMatch?.[1] ?? null,
      });
    }

    model.idFields = model.fields.filter((f) => f.isId).map((f) => f.name);
    models.push(model);
  }

  return { models, enums };
}

function sqlDefault(field: Field): string | null {
  if (field.default === null) return null;
  const value = field.default;

  if (value === "now()") return "now()";
  if (value === "uuid()" || value === "cuid()") return "gen_random_uuid()";
  if (value === "true" || value === "false") return value;
  if (/^-?\d+$/.test(value)) return value;
  if (/^"[^"]*"$/.test(value)) return `'${value.slice(1, -1).replace(/'/g, "''")}'`;
  if (/^[A-Z_]+$/.test(value)) return `'${value}'`;
  return null;
}

function columnType(field: Field, enums: Map<string, string[]>): string {
  if (enums.has(field.type)) return `"${field.type}"`;
  if (field.dbType === "Uuid") return "UUID";
  if (field.dbType === "Text") return "TEXT";
  return SCALAR_SQL[field.type] ?? "TEXT";
}

export function buildDdl(): string {
  const source = readFileSync(SCHEMA_PATH, "utf8");
  const { models, enums } = parseSchema(source);
  const byModel = new Map(models.map((m) => [m.name, m]));
  const out: string[] = ['CREATE EXTENSION IF NOT EXISTS "pgcrypto";'];

  for (const [name, values] of enums) {
    out.push(`CREATE TYPE "${name}" AS ENUM (${values.map((v) => `'${v}'`).join(", ")});`);
  }

  for (const model of models) {
    const columns: string[] = [];

    for (const field of model.fields) {
      const isScalar = SCALAR_SQL[field.type] !== undefined || enums.has(field.type);
      if (!isScalar) continue;

      const parts = [`  "${field.column}" ${columnType(field, enums)}`];
      if (!field.optional) parts.push("NOT NULL");

      const def = sqlDefault(field);
      if (def) parts.push(`DEFAULT ${def}`);

      columns.push(parts.join(" "));
    }

    const idColumns = model.idFields.map(
      (name) => `"${model.fields.find((f) => f.name === name)!.column}"`,
    );
    if (idColumns.length > 0) columns.push(`  PRIMARY KEY (${idColumns.join(", ")})`);

    out.push(`CREATE TABLE "${model.table}" (\n${columns.join(",\n")}\n);`);
  }

  for (const model of models) {
    const columnOf = (fieldName: string): string =>
      model.fields.find((f) => f.name === fieldName)?.column ?? fieldName;

    for (const field of model.fields.filter((f) => f.isUnique)) {
      out.push(
        `CREATE UNIQUE INDEX "${model.table}_${field.column}_key" ON "${model.table}" ("${field.column}");`,
      );
    }

    for (const [i, unique] of model.uniques.entries()) {
      const cols = unique.map((f) => `"${columnOf(f)}"`).join(", ");
      out.push(`CREATE UNIQUE INDEX "${model.table}_u${i}" ON "${model.table}" (${cols});`);
    }

    for (const [i, index] of model.indexes.entries()) {
      const cols = index.map((f) => `"${columnOf(f)}"`).join(", ");
      out.push(`CREATE INDEX "${model.table}_i${i}" ON "${model.table}" (${cols});`);
    }

    for (const relation of model.fields.filter((f) => f.isRelation)) {
      const target = byModel.get(relation.relationTarget);
      if (!target) continue;

      const local = relation.relationFields.map((f) => `"${columnOf(f)}"`).join(", ");
      const foreign = relation.relationRefs
        .map((f) => `"${target.fields.find((x) => x.name === f)?.column ?? f}"`)
        .join(", ");

      const onDelete =
        relation.onDelete === "Cascade"
          ? "CASCADE"
          : relation.onDelete === "SetNull"
            ? "SET NULL"
            : "NO ACTION";

      out.push(
        `ALTER TABLE "${model.table}" ADD CONSTRAINT "${model.table}_${relation.name}_fkey" ` +
          `FOREIGN KEY (${local}) REFERENCES "${target.table}" (${foreign}) ON DELETE ${onDelete};`,
      );
    }
  }

  out.push(
    'CREATE UNIQUE INDEX "document_types_global_key_key" ON "document_types" ("key") WHERE "server_id" IS NULL;',
  );

  return out.join("\n");
}

if (require.main === module) {
  process.stdout.write(`${buildDdl()}\n`);
}
