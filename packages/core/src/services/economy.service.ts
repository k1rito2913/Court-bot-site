import type { Logger } from "@court/shared";
import type {
  Cents,
  CreateFinancialOperationInput,
  EconomySettingsRepository,
  FinancialOperationRecord,
  FinancialOperationRepository,
  ServicePriceRepository,
  UpsertResult,
} from "../ports";

// Экономика.
export const DEFAULT_ORGANIZATION_PERCENT = 20;

export const SERVICE_KEY = {
  legalRehabilitation: "legal_rehabilitation",
  parole: "parole",
  defaultClaim: "claim_default",
} as const;

export function claimServiceKey(parserConfigId: string | null): string {
  return parserConfigId ? `claim:${parserConfigId}` : SERVICE_KEY.defaultClaim;
}

export interface MoneySplit {
  total: Cents;
  organization: Cents;
  employee: Cents;
  percent: number;
}

// Деление суммы.
export function splitByPercent(total: Cents, percent: number): MoneySplit {
  const safePercent = clampPercent(percent);
  const safeTotal = Math.round(Number.isFinite(total) ? total : 0);

  const organization = Math.round((safeTotal * safePercent) / 100);

  return {
    total: safeTotal,
    organization,
    employee: safeTotal - organization,
    percent: safePercent,
  };
}

export type AccrualResult = UpsertResult<FinancialOperationRecord>;

export interface ClaimAccrualInput {
  serverId: string;
  caseId: string;
  memberId: string | null;
  serviceKey: string;
  actorUserId?: string | null;
  occurredAt: Date;
}

export type ClaimAccrualOutcome =
  | { status: "accrued"; created: boolean; operation: FinancialOperationRecord }
  | { status: "no-price"; serviceKey: string };

export class EconomyService {
  constructor(
    private readonly deps: {
      operations: FinancialOperationRepository;
      settings: EconomySettingsRepository;
      prices: ServicePriceRepository;
      logger: Logger;
    },
  ) {}

  // Начисление за иск.
  async accrueForClaim(input: ClaimAccrualInput): Promise<ClaimAccrualOutcome> {
    const price = await this.deps.prices.current(input.serverId, input.serviceKey);

    if (!price || !price.isActive || price.price <= 0) {
      this.deps.logger.warn(
        { serverId: input.serverId, caseId: input.caseId, serviceKey: input.serviceKey },
        "Стоимость услуги не задана — начисление за иск пропущено",
      );
      return { status: "no-price", serviceKey: input.serviceKey };
    }

    const split = { total: price.price, organization: price.price, employee: 0, percent: 100 };

    const slot = await this.claimSlot(input.serverId, input.caseId);
    if (slot.posted) return { status: "accrued", created: false, operation: slot.posted };

    const result = await this.create({
      serverId: input.serverId,
      type: "CLAIM",
      memberId: input.memberId,
      amountTotal: split.total,
      amountOrganization: split.organization,
      amountEmployee: split.employee,
      organizationPercent: split.percent,
      idempotencyKey: slot.nextKey,
      source: "panel",
      caseId: input.caseId,
      comment: price.name,
      createdById: input.actorUserId ?? null,
      occurredAt: input.occurredAt,
    });

    return { status: "accrued", created: result.created, operation: result.record };
  }

  // Откат начисления.
  async reverseClaim(
    serverId: string,
    caseId: string,
    reason: string,
    actorUserId: string | null,
  ): Promise<boolean> {
    const existing = (await this.claimSlot(serverId, caseId)).posted;

    if (!existing) return false;

    await this.deps.operations.reverse(existing.id, reason, actorUserId);
    this.deps.logger.info({ serverId, caseId, operationId: existing.id }, "Начисление за иск отменено");

    return true;
  }

  // Начисление за юр. реабилитацию.
  async accrueForRehabilitation(input: {
    serverId: string;
    rehabilitationId: string;
    memberId: string;
    amount: Cents;
    occurredAt: Date;
  }): Promise<AccrualResult> {
    const percent = await this.organizationPercent(input.serverId);
    const split = splitByPercent(input.amount, percent);

    return this.create({
      serverId: input.serverId,
      type: "LEGAL_REHABILITATION",
      memberId: input.memberId,
      amountTotal: split.total,
      amountOrganization: split.organization,
      amountEmployee: split.employee,
      organizationPercent: split.percent,
      idempotencyKey: `rehab:${input.rehabilitationId}`,
      source: "discord",
      rehabilitationId: input.rehabilitationId,
      occurredAt: input.occurredAt,
    });
  }

  // Начисление за УДО.
  async accrueForParole(input: {
    serverId: string;
    paroleId: string;
    memberId: string;
    amount: Cents;
    occurredAt: Date;
  }): Promise<AccrualResult> {
    const percent = await this.organizationPercent(input.serverId);
    const split = splitByPercent(input.amount, percent);

    return this.create({
      serverId: input.serverId,
      type: "PAROLE",
      memberId: input.memberId,
      amountTotal: split.total,
      amountOrganization: split.organization,
      amountEmployee: split.employee,
      organizationPercent: split.percent,
      idempotencyKey: `parole:${input.paroleId}`,
      source: "discord",
      paroleId: input.paroleId,
      occurredAt: input.occurredAt,
    });
  }

  // Премия.
  async accrueBonusShare(input: {
    serverId: string;
    payoutId: string;
    memberId: string;
    amount: Cents;
    comment: string | null;
    createdById: string;
    occurredAt: Date;
  }): Promise<AccrualResult> {
    return this.create({
      serverId: input.serverId,
      type: "BONUS",
      memberId: input.memberId,
      amountTotal: input.amount,
      amountOrganization: 0,
      amountEmployee: input.amount,
      organizationPercent: 0,
      idempotencyKey: `bonus:${input.payoutId}:${input.memberId}`,
      source: "panel",
      bonusPayoutId: input.payoutId,
      comment: input.comment,
      createdById: input.createdById,
      occurredAt: input.occurredAt,
    });
  }

  private async claimSlot(
    serverId: string,
    caseId: string,
  ): Promise<{ posted: FinancialOperationRecord | null; nextKey: string }> {
    for (let episode = 1; episode <= MAX_CLAIM_EPISODES; episode++) {
      const key = claimKey(caseId, episode);
      const found = await this.deps.operations.findByIdempotencyKey(serverId, key);
      if (!found) return { posted: null, nextKey: key };
      if (found.status !== "REVERSED") return { posted: found, nextKey: key };
    }
    throw new Error(`У обращения ${caseId} слишком много отменённых начислений (${MAX_CLAIM_EPISODES})`);
  }

  private async organizationPercent(serverId: string): Promise<number> {
    const settings = await this.deps.settings.get(serverId);
    return clampPercent(settings?.organizationPercent ?? DEFAULT_ORGANIZATION_PERCENT);
  }

  private async create(
    input: CreateFinancialOperationInput,
  ): Promise<UpsertResult<FinancialOperationRecord>> {
    const result = await this.deps.operations.createIfAbsent(input);

    if (!result.created) {
      this.deps.logger.info(
        { serverId: input.serverId, idempotencyKey: input.idempotencyKey, type: input.type },
        "Операция с таким ключом уже существует — повторное начисление не выполнено",
      );
    }

    return result;
  }
}

export function validateBonusDistribution(
  fund: Cents,
  shares: { memberId: string; amount: Cents }[],
  options: { allowRemainder?: boolean } = {},
): { ok: true } | { ok: false; reason: string } {
  if (shares.length === 0) return { ok: false, reason: "Не выбран ни один сотрудник" };
  if (fund <= 0) return { ok: false, reason: "Премиальный фонд должен быть больше нуля" };

  const seen = new Set<string>();
  for (const share of shares) {
    if (seen.has(share.memberId)) {
      return { ok: false, reason: "Один сотрудник указан в распределении дважды" };
    }
    seen.add(share.memberId);

    if (!Number.isFinite(share.amount) || share.amount <= 0) {
      return { ok: false, reason: "Сумма премии должна быть больше нуля у каждого сотрудника" };
    }
  }

  const distributed = shares.reduce((sum, share) => sum + share.amount, 0);

  if (distributed > fund) {
    return { ok: false, reason: "Распределено больше, чем размер фонда" };
  }

  if (distributed !== fund && !options.allowRemainder) {
    return { ok: false, reason: "Распределён не весь фонд" };
  }

  return { ok: true };
}

// Предлагаемый фонд премий: доля судебной власти + перенесённый остаток.
export function suggestedBonusFund(employeeIncome: Cents, carryover: Cents): Cents {
  return Math.round((employeeIncome + carryover) / 100) * 100;
}

export type StatusStatKind = "NEUTRAL" | "ACCEPTED" | "RETURNED" | "RESOLVED" | "REJECTED";

export type ClaimAccrualDecision = "accrue" | "reverse" | "none";

// Начислять или откатывать.
export function claimAccrualDecision(
  previous: StatusStatKind | null,
  next: StatusStatKind | null,
): ClaimAccrualDecision {
  const wasResolved = previous === "RESOLVED";
  const isResolved = next === "RESOLVED";

  if (isResolved && !wasResolved) return "accrue";
  if (wasResolved && !isResolved) return "reverse";

  return "none";
}

export const claimKey = (caseId: string, episode = 1): string =>
  episode <= 1 ? `claim:${caseId}` : `claim:${caseId}:${episode}`;

const MAX_CLAIM_EPISODES = 100;

const clampPercent = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 100) return 100;
  return Math.round(value * 100) / 100;
};
