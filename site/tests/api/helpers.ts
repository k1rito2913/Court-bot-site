import crypto from "node:crypto";
import { Client } from "pg";
import { createHash, randomBytes } from "node:crypto";
import { SESSION_COOKIE } from "../../lib/session-cookie";

// eslint-disable-next-line @typescript-eslint/no-require-imports
require("../../scripts/load-env.cjs");

export const BASE_URL = (process.env.SITE_TEST_URL || "http://localhost:3100").replace(/\/+$/, "");

export type Actor = { userId: string; discordUserId: string; memberId: string | null; token: string };
export type Fixture = {
  db: Client;
  serverId: string;
  leader: Actor;
  judgeA: Actor;
  judgeB: Actor;
  outsider: Actor;
  caseId: string;
  otherCaseId: string;
  statusIds: string[];
  cleanup: () => Promise<void>;
};

const uuid = () => crypto.randomUUID();
const discordId = () => `1${Array.from({ length: 17 }, () => Math.floor(Math.random() * 10)).join("")}`;

async function resolveServer(db: Client) {
  const guild = (process.env.COURT_GUILD_ID || process.env.DISCORD_GUILD_ID || "").split(/[\s,;]+/).find(Boolean) ?? "";
  const rows = guild
    ? await db.query('SELECT id FROM servers WHERE discord_guild_id = $1 AND deleted_at IS NULL', [guild])
    : await db.query("SELECT id FROM servers WHERE deleted_at IS NULL AND is_active = true LIMIT 2");
  if (rows.rowCount !== 1) throw new Error("API-тестам нужен ровно один сервер суда в БД бота (или COURT_GUILD_ID)");
  return rows.rows[0].id as string;
}

async function makeActor(db: Client, serverId: string, name: string, opts: { member: boolean; role?: string }): Promise<Actor> {
  const userId = uuid();
  const did = discordId();
  await db.query("INSERT INTO users (id, discord_user_id, username, global_name, updated_at) VALUES ($1, $2, $3, $3, now())", [userId, did, name]);
  let memberId: string | null = null;
  if (opts.member) {
    memberId = uuid();
    await db.query("INSERT INTO server_members (id, server_id, user_id, display_name, is_active, updated_at) VALUES ($1, $2, $3, $4, true, now())", [memberId, serverId, userId, name]);
  }
  if (opts.role) {
    await db.query('INSERT INTO permissions (id, server_id, user_id, role, updated_at) VALUES ($1, $2, $3, $4::"AccessRole", now())', [uuid(), serverId, userId, opts.role]);
  }
  return { userId, discordUserId: did, memberId, token: await openSession(db, userId) };
}

// Сессия.
export async function openSession(db: Client, userId: string) {
  const token = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(token).digest("hex");
  await db.query("INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')", [uuid(), userId, hash]);
  return token;
}

async function makeCase(db: Client, serverId: string, title: string, statusId: string | null, assignee?: Actor) {
  const id = uuid();
  const external = `api-test-${id}`;
  await db.query(
    "INSERT INTO cases (id, server_id, external_id, url, title, status_id, last_activity_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, now(), now())",
    [id, serverId, external, `https://forum.example/${external}`, title, statusId],
  );
  if (assignee?.memberId) {
    await db.query('INSERT INTO case_assignments (id, case_id, member_id, role, is_presiding) VALUES ($1, $2, $3, \'JUDGE\', true)', [uuid(), id, assignee.memberId]);
  }
  return id;
}

export async function setup(label: string): Promise<Fixture> {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const serverId = await resolveServer(db);
  const tag = `${label}-${crypto.randomBytes(3).toString("hex")}`;
  const leader = await makeActor(db, serverId, `Leader ${tag}`, { member: true, role: "LEADER" });
  const judgeA = await makeActor(db, serverId, `Judge A ${tag}`, { member: true });
  const judgeB = await makeActor(db, serverId, `Judge B ${tag}`, { member: true });
  const outsider = await makeActor(db, serverId, `Outsider ${tag}`, { member: false });
  const statuses = await db.query("SELECT id FROM case_statuses WHERE server_id = $1 AND is_archived = false ORDER BY sort_order", [serverId]);
  const statusIds = statuses.rows.map((r: { id: string }) => r.id);
  const caseId = await makeCase(db, serverId, `API-тест ${tag}`, statusIds[0] ?? null, judgeA);
  const otherCaseId = await makeCase(db, serverId, `API-тест чужое ${tag}`, statusIds[0] ?? null, judgeB);
  const users = [leader, judgeA, judgeB, outsider].map((a) => a.userId);

  const cleanup = async () => {
    const cases = [caseId, otherCaseId];
    await db.query('DELETE FROM site."Document" WHERE "ownerId" = ANY($1::text[]) OR "caseId" = ANY($2::text[])', [users, cases]);
    await db.query('DELETE FROM site."Warrant" WHERE "issuedById" = ANY($1::text[])', [users]);
    for (const table of ["EvidenceItem", "CaseParty", "CaseBoard", "CaseNote", "Motion"]) {
      await db.query(`DELETE FROM site."${table}" WHERE "caseId" = ANY($1::text[])`, [cases]);
    }
    await db.query('DELETE FROM site."UserSignature" WHERE "userId" = ANY($1::text[])', [users]);
    await db.query('DELETE FROM site."Profile" WHERE "userId" = ANY($1::text[])', [users]);
    await db.query("DELETE FROM notifications WHERE payload->>'caseId' = ANY($1::text[])", [cases]);
    await db.query("DELETE FROM audit_logs WHERE actor_id = ANY($1::uuid[])", [users]);
    await db.query("DELETE FROM cases WHERE id = ANY($1::uuid[])", [cases]);
    await db.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [users]);
    await db.end();
  };
  return { db, serverId, leader, judgeA, judgeB, outsider, caseId, otherCaseId, statusIds, cleanup };
}

export type ApiResult<T = Record<string, unknown>> = { status: number; body: T };

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- ответы API разные, тесты проверяют их поля по месту
export async function api<T = any>(actor: Actor | null, method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {};
  if (actor) headers.Cookie = `${SESSION_COOKIE}=${actor.token}`;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${BASE_URL}${path}`, { method, headers, body: payload, redirect: "manual" });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    // Не JSON.
  }
  return { status: res.status, body: parsed as T };
}

export const actContent = (title: string, code: string, text = "Текст акта") =>
  JSON.stringify({ title, documentCode: code, caseNumber: "", date: "2026-09-19", sections: [{ id: "s1", title: "", html: `<p>${text}</p>` }], signers: [] });

export function hearingLocal(offsetDays = 2) {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(Math.floor(Math.random() * 20) + 2)}:${pad(Math.floor(Math.random() * 6) * 10)}`;
}

export async function insertAct(f: Fixture, owner: Actor, title = "Решение суда", code = "DC-1") {
  const id = `act_${uuid().replace(/-/g, "")}`;
  await f.db.query(
    'INSERT INTO site."Document" (id, "serverId", title, "documentType", content, "ownerId", "ownerName", "documentCode", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())',
    [id, f.serverId, title, "ACT", actContent(title, code), owner.userId, "Тестовый судья", code],
  );
  return { id, version: 1, title, documentCode: code };
}
