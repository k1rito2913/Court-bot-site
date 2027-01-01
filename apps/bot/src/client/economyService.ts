import type { PrismaClient } from "@court/db";
import {
  SqlEconomySettingsRepository,
  SqlFinancialOperationRepository,
  SqlServicePriceRepository,
  SafeArtifactRecorder,
  SqlDiscordArtifactRepository,
  fromCents,
  prismaExecutor,
  type SqlExecutor,
} from "@court/db";
import {
  EconomyService,
  type Cents,
  type ParoleSubmission,
  type RehabilitationSubmission,
} from "@court/core";
import type { Logger } from "@court/shared";

export interface EconomyChannels {
  rehabilitationThreadId: string | null;
  paroleThreadId: string | null;
}

export interface SubmissionContext {
  serverId: string;
  memberId: string;
  interactionId: string;
  submittedBy: { discordUserId: string; username: string };
}

export interface SubmissionResult<T> {
  id: string;
  created: boolean;
  record: T;
  amount: Cents;
  amountOrganization: Cents;
  amountEmployee: Cents;
  organizationPercent: number;
}

export interface EconomySubmissionService {
  channels(serverId: string): Promise<EconomyChannels>;
  submitRehabilitation(
    input: SubmissionContext & { data: RehabilitationSubmission },
  ): Promise<SubmissionResult<RehabilitationSubmission>>;
  submitParole(
    input: SubmissionContext & { data: ParoleSubmission },
  ): Promise<SubmissionResult<ParoleSubmission>>;
  rememberThread(
    table: "legal_rehabilitations" | "paroles",
    id: string,
    location: { channelId: string; threadId: string; messageId: string },
    artifact?: { serverId: string; label: string; body: unknown },
  ): Promise<void>;
  isPublished(table: "legal_rehabilitations" | "paroles", id: string): Promise<boolean>;
}

export function createEconomySubmissionService(
  prisma: PrismaClient,
  logger: Logger,
): EconomySubmissionService {
  const sql: SqlExecutor = prismaExecutor(prisma);
  const operations = new SqlFinancialOperationRepository(sql);
  const settings = new SqlEconomySettingsRepository(sql);
  const recorder = new SafeArtifactRecorder(new SqlDiscordArtifactRepository(sql), logger);

  const economy = new EconomyService({
    operations,
    settings,
    prices: new SqlServicePriceRepository(sql),
    logger,
  });

  async function insertOnce(
    table: "legal_rehabilitations" | "paroles",
    columns: string[],
    values: unknown[],
    serverId: string,
    interactionId: string,
  ): Promise<{ id: string; created: boolean }> {
    const placeholders = values.map((_, index) => `$${index + 1}`).join(", ");

    const inserted = await sql.query<{ id: string }>(
      `INSERT INTO ${table} (id, ${columns.join(", ")}, created_at, updated_at)
       VALUES (gen_random_uuid(), ${placeholders}, NOW(), NOW())
       ON CONFLICT (server_id, interaction_id) DO NOTHING
       RETURNING id`,
      values,
    );

    if (inserted[0]) return { id: inserted[0].id, created: true };

    const existing = await sql.query<{ id: string }>(
      `SELECT id FROM ${table} WHERE server_id = $1 AND interaction_id = $2`,
      [serverId, interactionId],
    );

    if (!existing[0]) {
      throw new Error(`Заявка ${interactionId} не создана и не найдена в ${table}`);
    }

    return { id: existing[0].id, created: false };
  }

  return {
    async channels(serverId) {
      const rows = await sql.query<EconomyChannels>(
        `SELECT rehabilitation_thread_id AS "rehabilitationThreadId",
                parole_thread_id         AS "paroleThreadId"
           FROM economy_settings WHERE server_id = $1`,
        [serverId],
      );

      return rows[0] ?? { rehabilitationThreadId: null, paroleThreadId: null };
    },

    async submitRehabilitation({ serverId, memberId, interactionId, data, submittedBy }) {
      const { id, created } = await insertOnce(
        "legal_rehabilitations",
        [
          "server_id",
          "member_id",
          "employee_nickname",
          "subject_nickname",
          "subject_passport",
          "document_url",
          "amount",
          "interaction_id",
          "submitted_by_discord_id",
          "submitted_by_username",
        ],
        [
          serverId,
          memberId,
          data.employeeNickname,
          data.subjectNickname,
          data.subjectPassport,
          data.documentUrl,
          fromCents(data.amount),
          interactionId,
          submittedBy.discordUserId,
          submittedBy.username,
        ],
        serverId,
        interactionId,
      );

      const accrual = await economy.accrueForRehabilitation({
        serverId,
        rehabilitationId: id,
        memberId,
        amount: data.amount,
        occurredAt: new Date(),
      });

      return {
        id,
        created,
        record: data,
        amount: accrual.record.amountTotal,
        amountOrganization: accrual.record.amountOrganization,
        amountEmployee: accrual.record.amountEmployee,
        organizationPercent: accrual.record.organizationPercent,
      };
    },

    async submitParole({ serverId, memberId, interactionId, data, submittedBy }) {
      const { id, created } = await insertOnce(
        "paroles",
        [
          "server_id",
          "member_id",
          "employee_nickname",
          "subject_nickname",
          "subject_passport",
          "articles",
          "amount",
          "document_url",
          "interaction_id",
          "submitted_by_discord_id",
          "submitted_by_username",
        ],
        [
          serverId,
          memberId,
          data.employeeNickname,
          data.subjectNickname,
          data.subjectPassport,
          data.articles,
          fromCents(data.amount),
          data.documentUrl,
          interactionId,
          submittedBy.discordUserId,
          submittedBy.username,
        ],
        serverId,
        interactionId,
      );

      const accrual = await economy.accrueForParole({
        serverId,
        paroleId: id,
        memberId,
        amount: data.amount,
        occurredAt: new Date(),
      });

      return {
        id,
        created,
        record: data,
        amount: accrual.record.amountTotal,
        amountOrganization: accrual.record.amountOrganization,
        amountEmployee: accrual.record.amountEmployee,
        organizationPercent: accrual.record.organizationPercent,
      };
    },

    async isPublished(table, id) {
      const rows = await sql.query<{ messageId: string | null }>(
        `SELECT discord_message_id AS "messageId" FROM ${table} WHERE id = $1`,
        [id],
      );
      return Boolean(rows[0]?.messageId);
    },

    async rememberThread(table, id, location, artifact) {
      if (artifact) {
        await recorder.record({
          serverId: artifact.serverId,
          kind: table === "paroles" ? "PAROLE_POST" : "REHABILITATION_POST",
          slot: `${table}:${id}`,
          label: artifact.label,
          entityId: id,
          channelId: location.channelId,
          messageId: location.messageId,
          body: artifact.body,
        });
      }

      await sql.query(
        `UPDATE ${table}
            SET discord_channel_id = $2,
                discord_thread_id = $3,
                discord_message_id = $4,
                updated_at = NOW()
          WHERE id = $1`,
        [id, location.channelId, location.threadId, location.messageId],
      );
    },
  };
}
