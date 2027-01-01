import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "./client";
import type {
  ApprovalItem,
  DiscordDirectory,
  RoleBindingItem,
  ReportItem,
  StatsSnapshot,
  CaseDetail,
  CaseListResponse,
  MemberItem,
  Me,
  ParserConfigItem,
  PositionItem,
  StatusItem,
  StatusStage,
} from "./types";

const base = (serverId: string) => `/api/servers/${serverId}`;

// Текущая сессия.
export const useMe = (enabled = true) =>
  useQuery({
    queryKey: ["me"],
    enabled,
    queryFn: () => api.get<Me>("/api/auth/me"),
    retry: (failureCount, error) =>
      !(error instanceof ApiError && error.status === 401) && failureCount < 2,
    staleTime: 5 * 60_000,
  });

// Автообновление состава.
const STAFF_REFRESH_MS = 15_000;

export const usePositions = (serverId: string, live = true) =>
  useQuery({
    queryKey: ["positions", serverId],
    queryFn: () => api.get<PositionItem[]>(`${base(serverId)}/positions`),
    refetchInterval: live ? STAFF_REFRESH_MS : false,
  });

export const useMembers = (serverId: string, live = true, enabled = true) =>
  useQuery({
    queryKey: ["members", serverId],
    queryFn: () => api.get<MemberItem[]>(`${base(serverId)}/members`),
    refetchInterval: live ? STAFF_REFRESH_MS : false,
    enabled,
  });

export const useRemovedMembers = (serverId: string, live = true) =>
  useQuery({
    queryKey: ["removed-members", serverId],
    queryFn: () => api.get<(MemberItem & { leftAt: string | null; dismissed: boolean })[]>(`${base(serverId)}/removed-members`),
    refetchInterval: live ? STAFF_REFRESH_MS : false,
  });

export const useStatuses = (serverId: string) =>
  useQuery({
    queryKey: ["statuses", serverId],
    queryFn: () => api.get<StatusItem[]>(`${base(serverId)}/statuses`),
  });

export const useCases = (serverId: string, params: Record<string, string | number>) => {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== "" && value !== undefined) query.set(key, String(value));
  }

  return useQuery({
    queryKey: ["cases", serverId, query.toString()],
    queryFn: () => api.get<CaseListResponse>(`${base(serverId)}/cases?${query.toString()}`),
    placeholderData: (previous) => previous,
  });
};

const isNotFound = (error: unknown): boolean => error instanceof ApiError && error.status === 404;

export const useCase = (serverId: string, caseId: string | undefined) =>
  useQuery({
    queryKey: ["case", serverId, caseId],
    queryFn: () => api.get<CaseDetail>(`${base(serverId)}/cases/${caseId}`),
    enabled: Boolean(caseId),
    retry: (failureCount, error) => !isNotFound(error) && failureCount < 1,
    refetchOnWindowFocus: (query) => !isNotFound(query.state.error),
  });

export const useParserConfigs = (serverId: string) =>
  useQuery({
    queryKey: ["parser", serverId],
    queryFn: () => api.get<ParserConfigItem[]>(`${base(serverId)}/parser-configs`),
  });

// Разделы форума для вкладок «Обращений».
export const useCaseSections = (serverId: string) =>
  useQuery({
    queryKey: ["parser", serverId, "sections"],
    queryFn: () => api.get<{ id: string; name: string }[]>(`${base(serverId)}/case-sections`),
    staleTime: 60_000,
  });

export const useApprovals = (serverId: string, enabled = true) =>
  useQuery({
    queryKey: ["approvals", serverId],
    queryFn: () => api.get<ApprovalItem[]>(`${base(serverId)}/approvals`),
    refetchInterval: 30_000,
    enabled,
  });

export const useStats = (serverId: string, period: "week" | "month") =>
  useQuery({
    queryKey: ["stats", serverId, period],
    queryFn: () => api.get<StatsSnapshot>(`${base(serverId)}/stats?period=${period}`),
  });

export type WorkedCase = { id: string; title: string; lastActivityAt: string | null; status: { name: string; color: string; stage?: StatusStage } | null; judges: string[] };

export const useWorkedCases = (serverId: string, period: "week" | "month") =>
  useQuery({
    queryKey: ["stats", serverId, period, "cases"],
    queryFn: () => api.get<WorkedCase[]>(`${base(serverId)}/stats/cases?period=${period}`),
  });

export const useReports = (serverId: string) =>
  useQuery({
    queryKey: ["reports", serverId],
    queryFn: () => api.get<ReportItem[]>(`${base(serverId)}/reports`),
  });

export const useDirectory = (serverId: string, enabled = true) =>
  useQuery({
    queryKey: ["directory", serverId],
    queryFn: () => api.get<DiscordDirectory>(`${base(serverId)}/discord/directory`),
    staleTime: 5 * 60_000,
    enabled,
  });

export const useRoleBindings = (serverId: string, enabled = true) =>
  useQuery({
    queryKey: ["role-bindings", serverId],
    queryFn: () => api.get<RoleBindingItem[]>(`${base(serverId)}/role-bindings`),
    enabled,
  });

// Сброс кэша после изменений.
export function useInvalidate(serverId: string) {
  const client = useQueryClient();
  return (...keys: string[]) => {
    for (const key of keys) void client.invalidateQueries({ queryKey: [key, serverId] });
  };
}

export { api, ApiError };

export type NotificationItem = { id: string; eventType: string; channelId: string | null; status: "PENDING" | "PROCESSING" | "SENT" | "FAILED" | "SKIPPED" | "AWAITING_CHANNEL"; attempts: number; lastError: string | null; discordMessageId: string | null; scheduledFor: string; processingAt: string | null; sentAt: string | null; failedAt: string | null; correlationId: string | null; createdAt: string; updatedAt: string };
export const useNotifications = (serverId: string, status?: NotificationItem["status"]) => useQuery({ queryKey: ["notifications", serverId, status], queryFn: () => api.get<{ total: number; items: NotificationItem[] }>(`${base(serverId)}/notifications${status ? `?status=${status}` : ""}`), refetchInterval: 15_000 });

export type EconomyPeriod = { kind: string; from: string; to: string };

export type EconomyReport = {
  period: EconomyPeriod;
  totalIncome: number;
  organizationIncome: number;
  employeeIncome: number;
  bonusPaid?: number;
  operations: number;
  averageOperation: number;
  byType: Record<string, { amount: number; operations: number }>;
  byClaimType: { name: string; amount: number; operations: number }[];
  employees: { memberId: string; displayName: string; income: number; bonus?: number; operations: number }[];
};

export type EconomyOperation = {
  id: string;
  type: string;
  status: "POSTED" | "REVERSED";
  amountTotal: number;
  amountOrganization: number;
  amountEmployee: number;
  organizationPercent: number;
  comment: string | null;
  occurredAt: string;
  memberName: string | null;
  reversedReason: string | null;
};

export type EconomySettings = {
  organizationPercent: number;
  currency: string;
  rehabilitationThreadId: string | null;
  paroleThreadId: string | null;
  kpiWeightLoad: number;
  kpiWeightAccept: number;
  kpiWeightTime: number;
  kpiNormDays: number;
};

export type ServicePrice = {
  id: string;
  key: string;
  name: string;
  price: number;
  isActive: boolean;
  effectiveFrom: string;
};

export type BonusShare = {
  id: string;
  memberId: string;
  memberName: string;
  passport: string | null;
  positionName: string | null;
  amount: number;
  transferAmount: number;
  issuedAt: string | null;
  issuedBy?: string | null;
};

export type BonusPayout = {
  id: string;
  fundAmount: number;
  carryOutAmount?: number;
  carryInAmount?: number;
  comment: string | null;
  periodFrom: string | null;
  periodTo: string | null;
  createdAt: string;
  authorName: string;
  shares: BonusShare[];
  unpublishedAt?: string | null;
};

export type PriceOption = { key: string; suggestedName: string };

export const usePriceOptions = (serverId: string) =>
  useQuery({
    queryKey: ["economy-price-options", serverId],
    queryFn: () => api.get<PriceOption[]>(`${base(serverId)}/economy/price-options`),
  });

const periodQuery = (period: string, from?: string, to?: string) =>
  period === "custom" && from && to
    ? `?period=custom&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
    : `?period=${period}`;

export const useEconomyReport = (serverId: string, period: string, from?: string, to?: string) =>
  useQuery({
    queryKey: ["economy-report", serverId, period, from, to],
    queryFn: () =>
      api.get<EconomyReport>(`${base(serverId)}/economy/report${periodQuery(period, from, to)}`),
  });

export const useEconomyOperations = (serverId: string, period: string, from?: string, to?: string) =>
  useQuery({
    queryKey: ["economy-operations", serverId, period, from, to],
    queryFn: () =>
      api.get<{ period: EconomyPeriod; items: EconomyOperation[] }>(
        `${base(serverId)}/economy/operations${periodQuery(period, from, to)}`,
      ),
  });

export const useEconomySettings = (serverId: string) =>
  useQuery({
    queryKey: ["economy-settings", serverId],
    queryFn: () => api.get<EconomySettings>(`${base(serverId)}/economy/settings`),
  });

export const useServicePrices = (serverId: string) =>
  useQuery({
    queryKey: ["economy-prices", serverId],
    queryFn: () => api.get<ServicePrice[]>(`${base(serverId)}/economy/prices`),
  });

export const useBonusPayouts = (serverId: string) =>
  useQuery({
    queryKey: ["economy-bonuses", serverId],
    queryFn: () => api.get<BonusPayout[]>(`${base(serverId)}/economy/bonuses`),
  });

export type BonusFund = {
  period: EconomyPeriod;
  employeeIncome: number;
  carryover: number;
  total: number;
};

export const useBonusFund = (serverId: string, from?: string, to?: string, enabled = true) =>
  useQuery({
    queryKey: ["economy-bonus-fund", serverId, from ?? "", to ?? ""],
    queryFn: () =>
      api.get<BonusFund>(
        `${base(serverId)}/economy/bonuses/fund${
          from && to ? `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}` : ""
        }`,
      ),
    enabled,
  });

export type JudgeKpi = {
  memberId: string;
  displayName: string;
  rank: number | null;
  counters: {
    judgeClaims: number;
    accepted: number;
    returned: number;
    rejected: number;
    resolved: number;
    averageDays: number;
  };
  kpi: {
    value: number | null;
    percent: number | null;
    load: number | null;
    accept: number | null;
    time: number | null;
    reason: string | null;
  };
};

export type KpiResponse = {
  period: EconomyPeriod;
  totalClaims: number;
  normDays: number;
  weights: { load: number; accept: number; time: number };
  judges: JudgeKpi[];
};

export const useEconomyKpi = (serverId: string, period: string, from?: string, to?: string) =>
  useQuery({
    queryKey: ["economy-kpi", serverId, period, from, to],
    queryFn: () =>
      api.get<KpiResponse>(`${base(serverId)}/economy/kpi${periodQuery(period, from, to)}`),
  });

export const useBonusPayout = (id: string) =>
  useQuery({
    queryKey: ["public-bonus", id],
    queryFn: () => api.get<BonusPayout>(`/api/public/bonus/${id}`),
    retry: false,
  });

export type DocflowNode = {
  id: string;
  kind: "GROUP" | "DOCUMENT";
  title: string;
  color: string | null;
  sortOrder: number;
  posX: number | null;
  posY: number | null;
  width: number | null;
  textAlign: NoteAlign | null;
  copyEnabled: boolean;
  template: { id: string; seq: number; name: string; style: string; documentType: string } | null;
};
export type NoteAlign = "left" | "center" | "right" | "justify";
export type DocflowSnapshot = {
  nodes: DocflowNode[];
  edges: { id: string; sourceId: string; sourceHandle: string; targetId: string; targetHandle: string }[];
  templates: { id: string; name: string; documentType: string; style: string }[];
  updatedAt: string | null;
};
export type DocflowTemplate = {
  id: string;
  seq: number;
  name: string;
  description: string | null;
  documentType: string;
  style: string;
  content: string;
  updatedAt: string;
  _count: { documents: number; nodes: number };
};

export const useDocflow = (serverId: string) =>
  useQuery({
    queryKey: ["docflow", serverId],
    queryFn: () => api.get<DocflowSnapshot>(`${base(serverId)}/docflow`),
    refetchInterval: 3_000,
  });

export const useDocflowTemplates = (serverId: string) =>
  useQuery({
    queryKey: ["docflow-templates", serverId],
    queryFn: () => api.get<DocflowTemplate[]>(`${base(serverId)}/docflow/templates`),
  });

// Свои шаблоны листа.
export type SheetDesign = { id: string; seq: number; name: string; base: string; layout: string; updatedAt: string };
export const useSheetDesigns = (serverId: string) =>
  useQuery({
    queryKey: ["sheet-designs", serverId],
    queryFn: () => api.get<{ stateName: string; items: SheetDesign[] }>(`${base(serverId)}/docflow/designs`),
  });
