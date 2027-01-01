import type {
  CreateFinancialOperationInput,
  EconomySettingsRecord,
  EconomySettingsRepository,
  FinancialOperationRecord,
  FinancialOperationRepository,
  ServicePriceRecord,
  ServicePriceRepository,
  UpsertResult,
} from "@court/core";
import { fromCents, toCents, type SqlExecutor } from "./sql-executor";

// Репозитории экономики.

const OPERATION_COLUMNS = `
  id,
  server_id,
  type,
  status,
  member_id,
  amount_total::text   AS amount_total,
  amount_organization::text AS amount_organization,
  amount_employee::text AS amount_employee,
  organization_percent::text AS organization_percent,
  idempotency_key,
  case_id,
  occurred_at
`;

interface OperationRow {
  id: string;
  server_id: string;
  type: FinancialOperationRecord["type"];
  status: FinancialOperationRecord["status"];
  member_id: string | null;
  amount_total: string;
  amount_organization: string;
  amount_employee: string;
  organization_percent: string;
  idempotency_key: string;
  case_id: string | null;
  occurred_at: Date | string;
}

const toOperation = (row: OperationRow): FinancialOperationRecord => ({
  id: row.id,
  serverId: row.server_id,
  type: row.type,
  status: row.status,
  memberId: row.member_id,
  amountTotal: toCents(row.amount_total),
  amountOrganization: toCents(row.amount_organization),
  amountEmployee: toCents(row.amount_employee),
  organizationPercent: Number(row.organization_percent),
  idempotencyKey: row.idempotency_key,
  caseId: row.case_id,
  occurredAt: new Date(row.occurred_at),
});

export class SqlFinancialOperationRepository implements FinancialOperationRepository {
  constructor(private readonly sql: SqlExecutor) {}

  // Создать, если ключа ещё нет.
  async createIfAbsent(
    input: CreateFinancialOperationInput,
  ): Promise<UpsertResult<FinancialOperationRecord>> {
    const rows = await this.sql.query<OperationRow>(
      `INSERT INTO financial_operations (
         id, server_id, type, member_id,
         amount_total, amount_organization, amount_employee, organization_percent,
         idempotency_key, source, case_id, rehabilitation_id, parole_id, bonus_payout_id,
         comment, created_by_id, occurred_at, created_at, updated_at
       )
       VALUES (
         gen_random_uuid(), $1, $2::"FinancialOperationType", $3,
         $4::numeric, $5::numeric, $6::numeric, $7::numeric,
         $8, $9, $10, $11, $12, $13,
         $14, $15, $16, NOW(), NOW()
       )
       ON CONFLICT (server_id, idempotency_key) DO NOTHING
       RETURNING ${OPERATION_COLUMNS}`,
      [
        input.serverId,
        input.type,
        input.memberId,
        fromCents(input.amountTotal),
        fromCents(input.amountOrganization),
        fromCents(input.amountEmployee),
        String(input.organizationPercent),
        input.idempotencyKey,
        input.source,
        input.caseId ?? null,
        input.rehabilitationId ?? null,
        input.paroleId ?? null,
        input.bonusPayoutId ?? null,
        input.comment ?? null,
        input.createdById ?? null,
        input.occurredAt,
      ],
    );

    const created = rows[0];
    if (created) return { created: true, record: toOperation(created) };

    const existing = await this.findByIdempotencyKey(input.serverId, input.idempotencyKey);

    if (!existing) {
      throw new Error(
        `Операция ${input.idempotencyKey} не создана и не найдена — проверьте целостность financial_operations`,
      );
    }

    return { created: false, record: existing };
  }

  async findByIdempotencyKey(
    serverId: string,
    idempotencyKey: string,
  ): Promise<FinancialOperationRecord | null> {
    const rows = await this.sql.query<OperationRow>(
      `SELECT ${OPERATION_COLUMNS} FROM financial_operations
        WHERE server_id = $1 AND idempotency_key = $2`,
      [serverId, idempotencyKey],
    );

    return rows[0] ? toOperation(rows[0]) : null;
  }

  // Отмена операции.
  async reverse(id: string, reason: string, reversedById: string | null): Promise<void> {
    await this.sql.query(
      `UPDATE financial_operations
          SET status = 'REVERSED',
              reversed_at = NOW(),
              reversed_by_id = $2,
              reversed_reason = $3,
              updated_at = NOW()
        WHERE id = $1 AND status = 'POSTED'`,
      [id, reversedById, reason],
    );
  }
}

export class SqlEconomySettingsRepository implements EconomySettingsRepository {
  constructor(private readonly sql: SqlExecutor) {}

  async get(serverId: string): Promise<EconomySettingsRecord | null> {
    const rows = await this.sql.query<{ organization_percent: string; currency: string }>(
      `SELECT organization_percent::text AS organization_percent, currency
         FROM economy_settings WHERE server_id = $1`,
      [serverId],
    );

    const row = rows[0];
    if (!row) return null;

    return { organizationPercent: Number(row.organization_percent), currency: row.currency };
  }
}

export class SqlServicePriceRepository implements ServicePriceRepository {
  constructor(private readonly sql: SqlExecutor) {}

  async current(serverId: string, key: string): Promise<ServicePriceRecord | null> {
    const rows = await this.sql.query<{
      key: string;
      name: string;
      price: string;
      is_active: boolean;
    }>(
      `SELECT key, name, price::text AS price, is_active
         FROM service_prices
        WHERE server_id = $1 AND key = $2 AND effective_to IS NULL`,
      [serverId, key],
    );

    const row = rows[0];
    if (!row) return null;

    return { key: row.key, name: row.name, price: toCents(row.price), isActive: row.is_active };
  }
}
