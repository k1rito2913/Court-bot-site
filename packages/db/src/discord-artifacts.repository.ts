import { randomUUID } from "node:crypto";
import type { ArtifactRecorder, DiscordArtifactKind, RecordArtifactInput } from "@court/core";
import type { Logger } from "@court/shared";
import type { SqlExecutor } from "./sql-executor";

export type DiscordArtifactState = "ACTIVE" | "MISSING" | "CHANNEL_MISSING";

export interface DiscordArtifactRow {
  id: string;
  serverId: string;
  kind: DiscordArtifactKind;
  slot: string;
  label: string;
  caseId: string | null;
  entityId: string | null;
  channelId: string;
  parentChannelId: string | null;
  messageId: string | null;
  threadId: string | null;
  body: unknown;
  state: DiscordArtifactState;
  checkedAt: Date | null;
  restoredFromId: string | null;
  supersededAt: Date | null;
  createdAt: Date;
}

const COLUMNS = `
  id,
  server_id         AS "serverId",
  kind,
  slot,
  label,
  case_id           AS "caseId",
  entity_id         AS "entityId",
  channel_id        AS "channelId",
  parent_channel_id AS "parentChannelId",
  message_id        AS "messageId",
  thread_id         AS "threadId",
  body,
  state,
  checked_at        AS "checkedAt",
  restored_from_id  AS "restoredFromId",
  superseded_at     AS "supersededAt",
  created_at        AS "createdAt"`;

// Реестр опубликованного.
export class SqlDiscordArtifactRepository {
  constructor(private readonly sql: SqlExecutor) {}

  async record(input: RecordArtifactInput): Promise<{ id: string }> {
    const slot = input.slot?.trim() || `once:${randomUUID()}`;
    const id = randomUUID();

    await this.sql.query(
      `UPDATE discord_artifacts
          SET superseded_at = NOW(), updated_at = NOW()
        WHERE server_id = $1 AND slot = $2 AND superseded_at IS NULL`,
      [input.serverId, slot],
    );

    await this.sql.query(
      `INSERT INTO discord_artifacts
         (id, server_id, kind, slot, label, case_id, entity_id, channel_id,
          parent_channel_id, message_id, thread_id, body, state, restored_from_id,
          created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, 'ACTIVE', $13, NOW(), NOW())`,
      [
        id,
        input.serverId,
        input.kind,
        slot,
        input.label.slice(0, 300),
        input.caseId ?? null,
        input.entityId ?? null,
        input.channelId,
        input.parentChannelId ?? null,
        input.messageId,
        input.threadId ?? null,
        JSON.stringify(input.body ?? {}),
        input.restoredFromId ?? null,
      ],
    );

    return { id };
  }

  async list(
    serverId: string,
    filter: {
      kind?: string | null;
      caseId?: string | null;
      state?: DiscordArtifactState | null;
      includeSuperseded?: boolean;
      limit: number;
      offset: number;
    },
  ): Promise<{ total: number; items: DiscordArtifactRow[] }> {
    const where = ["server_id = $1"];
    const params: unknown[] = [serverId];

    if (!filter.includeSuperseded) where.push("superseded_at IS NULL");
    if (filter.kind) {
      params.push(filter.kind);
      where.push(`kind = $${params.length}`);
    }
    if (filter.caseId) {
      params.push(filter.caseId);
      where.push(`case_id = $${params.length}`);
    }
    if (filter.state) {
      params.push(filter.state);
      where.push(`state = $${params.length}`);
    }

    const clause = where.join(" AND ");
    const [count] = await this.sql.query<{ total: number | string }>(
      `SELECT COUNT(*)::int AS total FROM discord_artifacts WHERE ${clause}`,
      params,
    );

    const items = await this.sql.query<DiscordArtifactRow>(
      `SELECT ${COLUMNS} FROM discord_artifacts WHERE ${clause}
        ORDER BY created_at DESC, id
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, filter.limit, filter.offset],
    );

    return { total: Number(count?.total ?? 0), items };
  }

  async get(serverId: string, id: string): Promise<DiscordArtifactRow | null> {
    const rows = await this.sql.query<DiscordArtifactRow>(
      `SELECT ${COLUMNS} FROM discord_artifacts WHERE server_id = $1 AND id = $2`,
      [serverId, id],
    );
    return rows[0] ?? null;
  }

  async findByMessageId(messageId: string): Promise<DiscordArtifactRow | null> {
    const rows = await this.sql.query<DiscordArtifactRow>(
      `SELECT ${COLUMNS} FROM discord_artifacts WHERE message_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [messageId],
    );
    return rows[0] ?? null;
  }

  async findByThreadId(threadId: string): Promise<DiscordArtifactRow | null> {
    const rows = await this.sql.query<DiscordArtifactRow>(
      `SELECT ${COLUMNS} FROM discord_artifacts WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [threadId],
    );
    return rows[0] ?? null;
  }

  async latestInSlot(serverId: string, slot: string): Promise<DiscordArtifactRow | null> {
    const rows = await this.sql.query<DiscordArtifactRow>(
      `SELECT ${COLUMNS} FROM discord_artifacts
        WHERE server_id = $1 AND slot = $2
        ORDER BY created_at DESC LIMIT 1`,
      [serverId, slot],
    );
    return rows[0] ?? null;
  }

  async markState(id: string, state: DiscordArtifactState): Promise<void> {
    await this.sql.query(
      `UPDATE discord_artifacts SET state = $2, checked_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [id, state],
    );
  }

  async markMessageMissing(messageId: string): Promise<number> {
    const rows = await this.sql.query<{ id: string }>(
      `UPDATE discord_artifacts SET state = 'MISSING', checked_at = NOW(), updated_at = NOW()
        WHERE message_id = $1 AND state = 'ACTIVE' RETURNING id`,
      [messageId],
    );
    return rows.length;
  }

  async markChannelMissing(channelId: string): Promise<number> {
    const rows = await this.sql.query<{ id: string }>(
      `UPDATE discord_artifacts SET state = 'CHANNEL_MISSING', checked_at = NOW(), updated_at = NOW()
        WHERE (channel_id = $1 OR thread_id = $1) AND state <> 'CHANNEL_MISSING' RETURNING id`,
      [channelId],
    );
    return rows.length;
  }
}

// Ошибки реестра не пробрасываем.
export class SafeArtifactRecorder implements ArtifactRecorder {
  constructor(
    private readonly repository: SqlDiscordArtifactRepository,
    private readonly logger: Logger,
  ) {}

  async record(input: RecordArtifactInput): Promise<void> {
    try {
      await this.repository.record(input);
    } catch (err) {
      this.logger.warn(
        { err: err instanceof Error ? err.message : String(err), kind: input.kind },
        "Не удалось записать опубликованное сообщение в реестр восстановления",
      );
    }
  }
}
