import { readFileSync } from "node:fs";
import { join } from "node:path";

interface Field {
  field: string;
  type: string;
  relationName: string | null;
}

const SCALARS = new Set([
  "String",
  "Int",
  "Boolean",
  "DateTime",
  "Float",
  "Decimal",
  "Json",
  "BigInt",
  "Bytes",
]);

function parse(source: string): { models: Map<string, Field[]>; enums: Set<string> } {
  const models = new Map<string, Field[]>();
  const enums = new Set<string>();
  let current: string | null = null;

  for (const raw of source.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("//")) continue;

    const model = line.match(/^model\s+(\w+)\s*\{/);
    if (model) {
      current = model[1]!;
      models.set(current, []);
      continue;
    }

    const enumMatch = line.match(/^enum\s+(\w+)\s*\{/);
    if (enumMatch) {
      enums.add(enumMatch[1]!);
      current = null;
      continue;
    }

    if (line === "}") {
      current = null;
      continue;
    }

    if (!current || line.startsWith("@@")) continue;

    const field = line.match(/^(\w+)\s+(\w+)/);
    if (!field) continue;

    const named = line.match(/@relation\(\s*"([^"]+)"/);
    models.get(current)!.push({
      field: field[1]!,
      type: field[2]!,
      relationName: named ? named[1]! : null,
    });
  }

  return { models, enums };
}

function enumValues(source: string): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  for (const match of source.matchAll(/enum\s+(\w+)\s*\{([\s\S]*?)\}/g)) {
    const values = new Set<string>();
    for (const line of match[2]!.split("\n")) {
      const value = line.trim().match(/^([A-Z][A-Z0-9_]*)\b/);
      if (value) values.add(value[1]!);
    }
    result.set(match[1]!, values);
  }
  return result;
}

function generatedEnumValues(source: string): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  for (const match of source.matchAll(/export const (\w+) = \{([\s\S]*?)\}\s+as const/g)) {
    const values = new Set<string>();
    for (const value of match[2]!.matchAll(/^\s*([A-Z][A-Z0-9_]*):/gm)) values.add(value[1]!);
    result.set(match[1]!, values);
  }
  return result;
}

function checkGeneratedEnums(schema: string): string[] {
  const generatedPath = join(process.cwd(), "packages", "db", "src", "generated", "enums.ts");
  if (!readFileExists(generatedPath)) return ["generated/enums.ts отсутствует: выполните npm run db:generate"];
  const schemaEnums = enumValues(schema);
  const generated = generatedEnumValues(readFileSync(generatedPath, "utf8"));
  const problems: string[] = [];
  for (const [name, values] of schemaEnums) {
    if (!generated.has(name)) {
      problems.push(`Generated Prisma enum ${name} отсутствует`);
      continue;
    }
    const generatedValues = generated.get(name)!;
    for (const value of values) if (!generatedValues.has(value)) problems.push(`Generated Prisma enum ${name} не содержит ${value}`);
    for (const value of generatedValues) if (!values.has(value)) problems.push(`Generated Prisma enum ${name} содержит устаревшее значение ${value}`);
  }
  return problems;
}

function readFileExists(path: string): boolean {
  try {
    readFileSync(path);
    return true;
  } catch {
    return false;
  }
}

function check(source: string): string[] {
  const { models, enums } = parse(source);
  const problems: string[] = [];

  for (const [model, fields] of models) {
    const targets = new Map<string, Field[]>();

    for (const field of fields) {
      if (SCALARS.has(field.type) || enums.has(field.type)) continue;

      const target = models.get(field.type);
      if (!target) {
        problems.push(`${model}.${field.field}: неизвестный тип ${field.type}`);
        continue;
      }

      const opposite = target.filter(
        (other) => other.type === model && other.relationName === field.relationName,
      );

      if (opposite.length === 0) {
        const suffix = field.relationName ? ` для связи "${field.relationName}"` : "";
        problems.push(`${model}.${field.field} → ${field.type}: нет встречного поля${suffix}`);
      }

      const list = targets.get(field.type) ?? [];
      list.push(field);
      targets.set(field.type, list);
    }

    for (const [target, list] of targets) {
      if (list.length > 1 && list.some((f) => !f.relationName)) {
        problems.push(`${model} → ${target}: несколько связей, но не все именованы`);
      }
    }
  }

  return problems;
}

const schemaPath = join(process.cwd(), "packages", "db", "prisma", "schema.prisma");
const schemaSource = readFileSync(schemaPath, "utf8");
const problems = [...check(schemaSource), ...checkGeneratedEnums(schemaSource)];

if (problems.length > 0) {
  console.error("Схема несогласована:");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

console.log("Связи схемы согласованы.");
