import { useState } from "react";
import { DatePicker } from "@court/ui";
import { MemberChip } from "../components/MemberChip";
import { todayIso } from "../components/doc/sheet";
import { usePageTitle, useUrlParam, useUrlText } from "../api/url-state";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  useBonusFund,
  useBonusPayouts,
  useEconomyKpi,
  useEconomyOperations,
  useEconomyReport,
  useEconomySettings,
  useInvalidate,
  useMembers,
  useMe,
  usePriceOptions,
  useServicePrices,
  type BonusPayout,
  type EconomyReport,
} from "../api/hooks";
import { useToast } from "../components/Toast";
import { publicUrl } from "../api/client";
import {
  Button,
  Cell,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  FilterBar,
  LoadingState,
  Modal,
  PageHeader,
  Panel,
  Row,
  SegmentedControl,
  StatCard,
  Table,
  Tag,
  formatDate,
} from "../components/ui";
import { moscowDayEnd, moscowDayKey, moscowDayStart } from "../moscow";

const money = (cents: number): string =>
  `$${(cents / 100).toLocaleString("ru-RU", { maximumFractionDigits: 2 })}`;

const digitsOnly = (value: string): string => value.replace(/\D+/g, "");

const TYPE_LABELS: Record<string, string> = {
  LEGAL_REHABILITATION: "Юр. реабилитации",
  PAROLE: "УДО",
  CLAIM: "Исковые заявления",
  BONUS: "Премии",
  ADJUSTMENT: "Корректировки",
};

type Tab = "overview" | "operations" | "kpi" | "submissions" | "bonuses" | "settings";

const TABS: { value: Tab; label: string }[] = [
  { value: "overview", label: "Сводка" },
  { value: "operations", label: "Операции" },
  { value: "kpi", label: "KPI и рейтинг" },
  { value: "submissions", label: "Заявки" },
  { value: "bonuses", label: "Премии" },
];

// Настройки экономики открываются из меню, а не вкладкой.
const ALL_TABS: Tab[] = [...TABS.map((t) => t.value), "settings"];

const PERIODS = [
  { value: "today", label: "Сегодня" },
  { value: "week", label: "Неделя" },
  { value: "month", label: "Месяц" },
];

type FundMode = "auto" | "manual";

const FUND_MODES: { value: FundMode; label: string }[] = [
  { value: "auto", label: "Доля + остаток" },
  { value: "manual", label: "Вручную" },
];

export default function Economy({ serverId }: { serverId: string }) {
  const [tab, setTab] = useUrlParam<Tab>("tab", ALL_TABS, "overview", (next) =>
    next === "submissions" ? ["period", "from", "to"] : next === "overview" || next === "operations" || next === "kpi" ? ["kind"] : ["kind", "period", "from", "to"],
  );
  const [period, setPeriod] = useUrlParam("period", ["today", "week", "month"] as const, "month");
  const [rangeFrom, setRangeFrom] = useUrlText("from");
  const [rangeTo, setRangeTo] = useUrlText("to");
  const range = { from: rangeFrom, to: rangeTo };
  const setRange = (next: { from: string; to: string } | ((r: { from: string; to: string }) => { from: string; to: string })) => {
    const value = typeof next === "function" ? next(range) : next;
    if (value.from !== rangeFrom) setRangeFrom(value.from);
    if (value.to !== rangeTo) setRangeTo(value.to);
  };
  usePageTitle(tab === "settings" ? "Настройки экономики" : "Экономика");

  const custom = range.from && range.to ? "custom" : period;
  const from = custom === "custom" ? moscowDayStart(range.from) : undefined;
  const to = custom === "custom" ? moscowDayEnd(range.to) : undefined;

  return (
    <div>
      <PageHeader title={tab === "settings" ? "Настройки экономики" : "Экономика"} description={tab === "settings" ? "Доля организации, веса KPI и стоимость типов обращений" : "Доход по обращениям, KPI, заявки и премии"}/>

      {tab !== "settings" && (
        <div className="mb-4">
          <SegmentedControl value={tab} options={TABS} onChange={setTab} />
        </div>
      )}

      {(tab === "overview" || tab === "operations" || tab === "kpi") && (
        <FilterBar>
          <SegmentedControl
            value={custom === "custom" ? "" : period}
            options={PERIODS}
            onChange={(value) => {
              setPeriod(value as "today" | "week" | "month");
              setRange({ from: "", to: "" });
            }}
          />
          <label className="flex items-center gap-2 text-muted">
            С
            <DatePicker compact className="w-[9.5rem]" today={todayIso()} value={range.from} label="Начало периода" onChange={(from) => setRange((r) => ({ ...r, from }))} />
          </label>
          <label className="flex items-center gap-2 text-muted">
            по
            <DatePicker compact className="w-[9.5rem]" today={todayIso()} value={range.to} label="Конец периода" onChange={(to) => setRange((r) => ({ ...r, to }))} />
          </label>
          {custom === "custom" && (
            <Button variant="ghost" onClick={() => setRange({ from: "", to: "" })}>
              Сбросить
            </Button>
          )}
        </FilterBar>
      )}

      {tab === "overview" && <Overview serverId={serverId} period={custom} from={from} to={to} />}
      {tab === "operations" && <Operations serverId={serverId} period={custom} from={from} to={to} />}
      {tab === "kpi" && <Kpi serverId={serverId} period={custom} from={from} to={to} />}
      {tab === "submissions" && <Submissions serverId={serverId} />}
      {tab === "bonuses" && <Bonuses serverId={serverId} />}
      {tab === "settings" && <Settings serverId={serverId} />}
    </div>
  );
}

function PeriodNote({ period }: { period: EconomyReport["period"] }) {
  return (
    <p className="mb-3 text-sm text-muted">
      Период: с {formatDate(period.from)} по {formatDate(period.to)}
    </p>
  );
}

function Overview({
  serverId,
  period,
  from,
  to,
}: {
  serverId: string;
  period: string;
  from?: string;
  to?: string;
}) {
  const report = useEconomyReport(serverId, period, from, to);

  if (report.isLoading) return <LoadingState />;
  if (report.error) return <ErrorState error={report.error} />;
  if (!report.data) return <EmptyState title="Нет данных" />;

  const data = report.data;

  const sources = Object.entries(data.byType).filter(([type]) => type !== "BONUS");
  const sourceMax = Math.max(1, ...sources.map(([, value]) => value.amount));
  const bonusPaid = data.bonusPaid ?? data.byType.BONUS?.amount ?? 0;

  return (
    <div className="grid gap-4">
      <div>
        <PeriodNote period={data.period} />
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-3">
          <StatCard label="Общий доход" value={money(data.totalIncome)} />
          <StatCard label="Доход в казну" value={money(data.organizationIncome)} />
          <StatCard label="Доля судебной власти" value={money(data.employeeIncome)} />
          <StatCard label="Выплачено премий" value={money(bonusPaid)} />
          <StatCard label="Операций" value={String(data.operations)} />
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Доход по источникам">
          <ul className="flex flex-col gap-[.7rem]">
            {sources.map(([type, value]) => (
              <li key={type}>
                <div className="flex justify-between gap-3 text-[.875rem]">
                  <span className="text-ink">{TYPE_LABELS[type] ?? type}</span>
                  <span className="text-muted">
                    {value.operations} опер. | <span className="text-ink">{money(value.amount)}</span>
                  </span>
                </div>
                <span className="block h-[.4rem] mt-[.3rem] rounded-[999px] bg-inset overflow-hidden [&>span]:block [&>span]:h-full [&>span]:rounded-[inherit] [&>span]:bg-muted [&>span]:min-w-0.5" aria-hidden>
                  <span style={{ width: `${Math.round((value.amount / sourceMax) * 100)}%` }} />
                </span>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel
          title="Доход по типам обращений"
        >
          {data.byClaimType.length === 0 ? (
            <EmptyState
              title="Пока по нулям"
            />
          ) : (
            <Table head={["Тип обращения", "Рассмотрено", { label: "Сумма", align: "right" }]}>
              {data.byClaimType.map((row) => (
                <Row key={row.name}>
                  <Cell>{row.name}</Cell>
                  <Cell muted>{row.operations}</Cell>
                  <Cell align="right">{money(row.amount)}</Cell>
                </Row>
              ))}
            </Table>
          )}
        </Panel>
      </div>

      <Panel title="Доход судей" flush>
        {data.employees.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Пока по нулям" />
          </div>
        ) : (
          <Table head={["Судья", "Операций", { label: "Доход", align: "right" }, { label: "Премии", align: "right" }]}>
            {data.employees.map((employee) => (
              <Row key={employee.memberId}>
                <Cell><MemberChip serverId={serverId} memberId={employee.memberId} name={employee.displayName} /></Cell>
                <Cell muted>{employee.operations}</Cell>
                <Cell align="right">{money(employee.income)}</Cell>
                <Cell align="right" muted={!employee.bonus}>
                  {employee.bonus ? money(employee.bonus) : "—"}
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </Panel>
    </div>
  );
}


function Operations({
  serverId,
  period,
  from,
  to,
}: {
  serverId: string;
  period: string;
  from?: string;
  to?: string;
}) {
  const operations = useEconomyOperations(serverId, period, from, to);

  if (operations.isLoading) return <LoadingState />;
  if (operations.error) return <ErrorState error={operations.error} />;

  const items = operations.data?.items ?? [];

  if (items.length === 0) {
    return <Panel> <EmptyState title="Пока пусто" /> </Panel>;
  }

  return (
    <Panel title="История операций">
      <Table head={["Дата", "Тип", "Судья", "Организация", "Сумма", ""]}>
        {items.map((item) => (
          <Row key={item.id}>
            <Cell nowrap muted>{formatDate(item.occurredAt)}</Cell>
            <Cell>{TYPE_LABELS[item.type] ?? "Операция"}</Cell>
            <Cell>{item.memberName ? <MemberChip serverId={serverId} name={item.memberName} /> : "—"}</Cell>
            <Cell muted>
              {item.amountOrganization > 0
                ? `${money(item.amountOrganization)} (${item.organizationPercent}%)`
                : "—"}
            </Cell>
            <Cell align="right">{money(item.amountTotal)}</Cell>
            <Cell>
              {item.status === "REVERSED" && <Tag>Отменена</Tag>}
            </Cell>
          </Row>
        ))}
      </Table>
    </Panel>
  );
}

function Bonuses({ serverId }: { serverId: string }) {
  const payouts = useBonusPayouts(serverId);
  const staff = useMembers(serverId);
  const me = useMe();
  const invalidate = useInvalidate(serverId);
  const toast = useToast();

  const [fund, setFund] = useState("");
  const [fundMode, setFundMode] = useState<FundMode>("auto");
  const [carryOver, setCarryOver] = useState(false);
  const [comment, setComment] = useState("");
  const [range, setRange] = useState({ from: "", to: "" });
  const [shares, setShares] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const members = staff.data ?? [];

  const canIssue = Boolean(
    me.data?.servers.find((s) => s.id === serverId)?.scopes.includes("economy.issue"),
  );

  const fundFrom = range.from && range.to ? moscowDayStart(range.from) : undefined;
  const fundTo = range.from && range.to ? moscowDayEnd(range.to) : undefined;
  const autoFund = fundMode === "auto";
  const suggested = useBonusFund(serverId, fundFrom, fundTo, autoFund);

  const toCents = (value: string) => Math.round(Number(value.replace(",", ".")) * 100);
  const fundCents = autoFund ? (suggested.data?.total ?? 0) : fund ? toCents(fund) : 0;
  const distributed = Object.values(shares).reduce(
    (sum, value) => sum + (value ? toCents(value) : 0),
    0,
  );
  const remainder = fundCents - distributed;
  const carryRemainder = remainder > 0 && carryOver;
  const canSubmit =
    fundCents > 0 && distributed > 0 && remainder >= 0 && (remainder === 0 || carryRemainder);

  const submit = async () => {
    setSaving(true);
    try {
      await api.post(`/api/servers/${serverId}/economy/bonuses`, {
        fundAmount: fundCents,
        autoFund,
        carryOver: carryRemainder,
        comment: comment || undefined,
        periodFrom: range.from ? moscowDayStart(range.from) : undefined,
        periodTo: range.to ? moscowDayEnd(range.to) : undefined,
        shares: Object.entries(shares)
          .filter(([, value]) => value && toCents(value) > 0)
          .map(([memberId, value]) => ({ memberId, amount: toCents(value) })),
      });

      toast.notify("Список на премии сформирован", "success");
      setFund("");
      setCarryOver(false);
      setComment("");
      setShares({});
      invalidate("economy-bonuses", "economy-bonus-fund", "economy-report", "economy-operations");
    } catch (error) {
      toast.notify(error instanceof Error ? error.message : "Не удалось выдать премию", "error");
    } finally {
      setSaving(false);
    }
  };

  const toggleIssued = async (payoutId: string, shareId: string, issued: boolean) => {
    try {
      await api.post(
        `/api/servers/${serverId}/economy/bonuses/${payoutId}/shares/${shareId}`,
        { issued },
      );
      invalidate("economy-bonuses");
    } catch (error) {
      toast.notify(error instanceof Error ? error.message : "Не удалось изменить отметку", "error");
    }
  };

  return (
    <div className="grid gap-4">
      <Panel title="Новый список на премии">
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Премиальный фонд"
              hint={
                autoFund && suggested.data
                  ? `Доля судебной власти ${money(suggested.data.employeeIncome)} + остаток ${money(suggested.data.carryover)}`
                  : undefined
              }
            >
              <div className="flex flex-wrap items-center gap-2">
                <SegmentedControl value={fundMode} options={FUND_MODES} onChange={setFundMode} />
                <input
                  className="min-w-[8rem] flex-1 disabled:cursor-not-allowed"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={autoFund ? (suggested.data ? String(suggested.data.total / 100) : "") : fund}
                  onChange={(e) => setFund(digitsOnly(e.target.value))}
                  disabled={autoFund}
                  placeholder={autoFund ? "—" : "100000"}
                />
              </div>
            </Field>
            <Field label="Основание (опционально)">
              <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="За дикий свэг" />
            </Field>
            <Field label="Период с">
              <DatePicker compact today={todayIso()} value={range.from} label="Начало периода" onChange={(from) => setRange((r) => ({ ...r, from }))} />
            </Field>
            <Field label="Период по">
              <DatePicker compact today={todayIso()} value={range.to} label="Конец периода" onChange={(to) => setRange((r) => ({ ...r, to }))} />
            </Field>
          </div>

          {members.length === 0 ? (
              <EmptyState title="Состав пустой" />
          ) : (
            <Table head={["Судья", "Паспорт", { label: "Сумма", compact: true }]}>
              {members.map((member) => (
                <Row key={member.memberId}>
                  <Cell><MemberChip serverId={serverId} memberId={member.memberId} name={member.displayName ?? member.username} /></Cell>
                  <Cell muted nowrap>{member.passportNumber ?? "—"}</Cell>
                  <Cell nowrap>
                    <input
                      className="w-28"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={shares[member.memberId] ?? ""}
                      onChange={(e) =>
                        setShares((prev) => ({ ...prev, [member.memberId]: digitsOnly(e.target.value) }))
                      }
                      placeholder="0"
                    />
                  </Cell>
                </Row>
              ))}
            </Table>
          )}

          <div className="flex items-center justify-between text-sm">
            <span className={remainder === 0 ? "text-muted" : "text-ink"}>
              {fundCents === 0 ? (
                "Укажите фонд"
              ) : remainder === 0 ? (
                "Фонд распределён полностью"
              ) : remainder > 0 ? (
                <>
                  {carryOver
                    ? `Остаток ${money(remainder)} будет перенесён на следующую неделю`
                    : `Не распределено: ${money(remainder)}`}
                  {" | "}
                  <button
                    type="button"
                    className="segmented-option hover:text-accent"
                    onClick={() => setCarryOver(!carryOver)}
                  >
                    {carryOver ? "отменить" : "перенести"}
                  </button>
                </>
              ) : (
                `Превышение фонда: ${money(-remainder)}`
              )}
            </span>
            <Button onClick={submit} disabled={saving || !canSubmit}>
              Сформировать список
            </Button>
          </div>
        </div>
      </Panel>

      {payouts.isLoading ? (
        <LoadingState />
      ) : (payouts.data ?? []).length === 0 ? (
        <Panel>
          <EmptyState title="Пока пусто" />
        </Panel>
      ) : (
        (payouts.data ?? []).map((payout) => (
          <BonusSheet
            key={payout.id}
            serverId={serverId}
            payout={payout}
            canIssue={canIssue}
            onToggle={(shareId, issued) => void toggleIssued(payout.id, shareId, issued)}
            onChanged={() => invalidate("economy-bonuses", "economy-bonus-fund", "economy-report", "economy-operations")}
          />
        ))
      )}
    </div>
  );
}

// Список на премии.
function BonusSheet({
  serverId,
  payout,
  canIssue,
  onToggle,
  onChanged,
}: {
  serverId: string;
  payout: BonusPayout;
  canIssue: boolean;
  onToggle: (shareId: string, issued: boolean) => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const me = useMe();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const period =
    payout.periodFrom && payout.periodTo
      ? `от ${formatDate(payout.periodFrom)} по ${formatDate(payout.periodTo)}`
      : `от ${formatDate(payout.createdAt)}`;

  const issued = payout.shares.filter((share) => share.issuedAt).length;
  const hidden = Boolean(payout.unpublishedAt);

  const setPublished = async (published: boolean) => {
    try {
      await api.post(`/api/servers/${serverId}/economy/bonuses/${payout.id}/publication`, { published });
      toast.notify(published ? "Список опубликован" : "Список снят с публикации", "success");
      onChanged();
    } catch (error) {
      toast.notify(error instanceof Error ? error.message : "Не удалось изменить публикацию", "error");
    }
  };

  return (
    <article className={`border border-rule rounded-[10px] bg-panel overflow-hidden ${hidden ? "border-dashed" : ""}`}>
      <header className="flex flex-wrap items-start justify-between gap-3 py-[.9rem] px-4 border-b border-b-rule">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-ink">Список на премии в период {period}</h3>
            {hidden ? <Tag tone="warn">Снят с публикации</Tag> : <Tag tone="ok">Опубликован</Tag>}
          </div>
          <p className="mt-1 caption">
            Фонд <span className="text-ink">{money(payout.fundAmount)}</span> | выдано {issued} из {payout.shares.length}
            {payout.carryInAmount ? ` | из остатка прошлых недель ${money(payout.carryInAmount)}` : ""}
            {payout.carryOutAmount ? ` | перенесено на следующую неделю ${money(payout.carryOutAmount)}` : ""}
            {payout.comment ? ` | ${payout.comment}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <a className="btn btn-compact btn-secondary h-7.5 border-rule" href={publicUrl(`/bonus/${payout.id}`, me.data?.access.siteUrl)} target="_blank" rel="noreferrer">
            Открыть списком
          </a>
          {canIssue && (
            <>
              <Button size="sm" variant="ghost" onClick={() => void setPublished(hidden)}>
                {hidden ? "Опубликовать" : "Снять с публикации"}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                Изменить
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setDeleting(true)}>
                Удалить
              </Button>
            </>
          )}
        </div>
      </header>
      <Table
        head={[
          "Должность",
          "Кому",
          "Паспорт",
          { label: "Премия", compact: true },
          { label: "К переводу (÷1,03)", compact: true },
          { label: "Статус", compact: true },
          canIssue ? { label: "", compact: true } : null,
        ].filter((value) => value !== null)}
      >
        {payout.shares.map((share) => (
          <Row key={share.id}>
            <Cell muted>{share.positionName ?? "—"}</Cell>
            <Cell><MemberChip serverId={serverId} memberId={share.memberId} name={share.memberName} /></Cell>
            <Cell muted nowrap>{share.passport ?? "—"}</Cell>
            <Cell nowrap>{money(share.amount)}</Cell>
            <Cell nowrap>{money(share.transferAmount)}</Cell>
            <Cell nowrap>
              {share.issuedAt ? (
                <Tag tone="ok">Выдано{share.issuedBy ? ` | ${share.issuedBy}` : ""}</Tag>
              ) : (
                <span className="text-muted">Не выдано</span>
              )}
            </Cell>
            {canIssue && (
              <Cell align="right">
                <label className="relative inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={Boolean(share.issuedAt)}
                    onChange={(event) => onToggle(share.id, event.target.checked)}
                  />
                  <span className="sr-only">Отметить выдачу</span>
                </label>
              </Cell>
            )}
          </Row>
        ))}
        <Row>
          <Cell />
          <Cell>
            <strong>Итого</strong>
          </Cell>
          <Cell />
          <Cell>
            <strong>{money(payout.fundAmount)}</strong>
          </Cell>
          <Cell>
            <strong>{money(payout.shares.reduce((sum, share) => sum + share.transferAmount, 0))}</strong>
          </Cell>
          <Cell />
          {canIssue && <Cell />}
        </Row>
      </Table>

      {editing && (
        <BonusEditor
          serverId={serverId}
          payout={payout}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            onChanged();
          }}
        />
      )}
      <ConfirmDialog
        open={deleting}
        title="Удалить список на премии?"
        onCancel={() => setDeleting(false)}
        onConfirm={async () => {
          try {
            await api.del(`/api/servers/${serverId}/economy/bonuses/${payout.id}`);
            toast.notify("Список на премии удалён", "success");
            setDeleting(false);
            onChanged();
          } catch (error) {
            setDeleting(false);
            toast.notify(error instanceof Error ? error.message : "Не удалось удалить список", "error");
          }
        }}
      />
    </article>
  );
}

// Правка списка на премии.
function BonusEditor({
  serverId,
  payout,
  onClose,
  onSaved,
}: {
  serverId: string;
  payout: BonusPayout;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const toMoney = (cents: number) => String(cents / 100);
  const toCents = (value: string) => Math.round(Number(value.replace(",", ".")) * 100);
  const [fund, setFund] = useState(toMoney(payout.fundAmount));
  const [carryOver, setCarryOver] = useState((payout.carryOutAmount ?? 0) > 0);
  const [comment, setComment] = useState(payout.comment ?? "");
  const [range, setRange] = useState({ from: payout.periodFrom ? moscowDayKey(payout.periodFrom) : "", to: payout.periodTo ? moscowDayKey(payout.periodTo) : "" });
  const [amounts, setAmounts] = useState<Record<string, string>>(() => Object.fromEntries(payout.shares.map((s) => [s.id, toMoney(s.amount)])));
  const [saving, setSaving] = useState(false);

  const fundCents = fund ? toCents(fund) : 0;
  const distributed = Object.values(amounts).reduce((sum, value) => sum + (value ? toCents(value) : 0), 0);
  const remainder = fundCents - distributed;
  const carryRemainder = remainder > 0 && carryOver;
  const valid =
    fundCents > 0 &&
    Object.values(amounts).every((v) => v && toCents(v) > 0) &&
    remainder >= 0 &&
    (remainder === 0 || carryRemainder);

  const save = async () => {
    setSaving(true);
    try {
      await api.patch(`/api/servers/${serverId}/economy/bonuses/${payout.id}`, {
        fundAmount: fundCents,
        carryOver: carryRemainder,
        comment: comment.trim() || null,
        periodFrom: range.from ? moscowDayStart(range.from) : null,
        periodTo: range.to ? moscowDayEnd(range.to) : null,
        shares: payout.shares.map((share) => ({ id: share.id, amount: toCents(amounts[share.id] ?? "0") })),
      });
      toast.notify("Список на премии изменён", "success");
      onSaved();
    } catch (error) {
      toast.notify(error instanceof Error ? error.message : "Не удалось сохранить список", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title="Изменить список на премии"
      onClose={onClose}
      footer={
        <>
          <span className={`mr-auto self-center text-[0.8125rem] ${remainder === 0 || carryRemainder ? "text-muted" : "text-warn"}`}>
            {remainder === 0 ? (
              "Фонд распределён полностью"
            ) : remainder > 0 ? (
              <>
                {carryRemainder
                  ? `Остаток ${money(remainder)} будет перенесён на следующую неделю`
                  : `Не распределено: ${money(remainder)}`}
                {" | "}
                <button
                  type="button"
                  className="underline underline-offset-2 hover:text-accent"
                  onClick={() => setCarryOver(!carryOver)}
                >
                  {carryRemainder ? "отменить" : "перенести →"}
                </button>
              </>
            ) : (
              `Превышение фонда: ${money(-remainder)}`
            )}
          </span>
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="primary" disabled={!valid || saving} onClick={() => void save()}>
            {saving ? "Сохраняем…" : "Сохранить"}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Премиальный фонд">
            <input
              inputMode="numeric"
              pattern="[0-9]*"
              value={fund}
              onChange={(e) => setFund(digitsOnly(e.target.value))}
            />
          </Field>
          <Field label="Основание">
            <input value={comment} onChange={(e) => setComment(e.target.value)} />
          </Field>
          <Field label="Период с">
            <DatePicker compact today={todayIso()} value={range.from} label="Начало периода" onChange={(from) => setRange((r) => ({ ...r, from }))} />
          </Field>
          <Field label="Период по">
            <DatePicker compact today={todayIso()} value={range.to} label="Конец периода" onChange={(to) => setRange((r) => ({ ...r, to }))} />
          </Field>
        </div>
        <div className="grid gap-2">
          {payout.shares.map((share) => (
            <label key={share.id} className="flex items-center justify-between gap-3">
              <span className="min-w-0 truncate text-ink">
                <MemberChip serverId={serverId} memberId={share.memberId} name={share.memberName} /> <span className="text-muted">{share.positionName ? `| ${share.positionName}` : ""}</span>
              </span>
              <input
                className="w-32"
                inputMode="numeric"
                pattern="[0-9]*"
                value={amounts[share.id] ?? ""}
                onChange={(e) => setAmounts((prev) => ({ ...prev, [share.id]: digitsOnly(e.target.value) }))}
              />
            </label>
          ))}
        </div>
      </div>
    </Modal>
  );
}

function Settings({ serverId }: { serverId: string }) {
  const settings = useEconomySettings(serverId);
  const invalidate = useInvalidate(serverId);
  const toast = useToast();

  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  if (settings.isLoading) return <LoadingState />;
  if (settings.error) return <ErrorState error={settings.error} />;

  const current = settings.data!;
  const value = (key: string, fallback: string | number | null) =>
    draft[key] ?? String(fallback ?? "");

  const save = async () => {
    setSaving(true);
    try {
      await api.put(`/api/servers/${serverId}/economy/settings`, {
        organizationPercent: Number(value("organizationPercent", current.organizationPercent)),
        kpiWeightLoad: Number(value("kpiWeightLoad", current.kpiWeightLoad)),
        kpiWeightAccept: Number(value("kpiWeightAccept", current.kpiWeightAccept)),
        kpiWeightTime: Number(value("kpiWeightTime", current.kpiWeightTime)),
        kpiNormDays: Number(value("kpiNormDays", current.kpiNormDays)),
        rehabilitationThreadId: value("rehabilitationThreadId", current.rehabilitationThreadId),
        paroleThreadId: value("paroleThreadId", current.paroleThreadId),
      });

      toast.notify("Настройки сохранены", "success");
      setDraft({});
      invalidate("economy-settings");
    } catch (error) {
      toast.notify(error instanceof Error ? error.message : "Не удалось сохранить", "error");
    } finally {
      setSaving(false);
    }
  };

  const input = (key: string, fallback: string | number | null) => (
    <input
      value={value(key, fallback)}
      onChange={(e) => setDraft((prev) => ({ ...prev, [key]: e.target.value }))}
    />
  );

  return (
    <div className="grid gap-4">
      <Panel
        title="Процент организации"
      >
        <Field label="Доля организации, %">{input("organizationPercent", current.organizationPercent)}</Field>
      </Panel>

      <Panel title="KPI" description="Сумма трёх весов должна равняться единице.">
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="α — нагрузка">{input("kpiWeightLoad", current.kpiWeightLoad)}</Field>
          <Field label="β — качество">{input("kpiWeightAccept", current.kpiWeightAccept)}</Field>
          <Field label="γ — своевременность">{input("kpiWeightTime", current.kpiWeightTime)}</Field>
          <Field label="Норматив, дней">{input("kpiNormDays", current.kpiNormDays)}</Field>
        </div>
      </Panel>

      <Panel
        title="Discord"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Ветка юр. реабилитаций">
            {input("rehabilitationThreadId", current.rehabilitationThreadId)}
          </Field>
          <Field label="Ветка УДО">{input("paroleThreadId", current.paroleThreadId)}</Field>
        </div>
      </Panel>

      <div>
        <Button onClick={save} disabled={saving || Object.keys(draft).length === 0}>
          Сохранить
        </Button>
      </div>

      <ClaimPrices serverId={serverId} />
    </div>
  );
}

// Цены за обращения.
function ClaimPrices({ serverId }: { serverId: string }) {
  const prices = useServicePrices(serverId);
  const options = usePriceOptions(serverId);
  const invalidate = useInvalidate(serverId);
  const toast = useToast();

  const [draft, setDraft] = useState({ key: "", name: "", price: "" });

  const save = async (key: string, name: string, price: string) => {
    try {
      await api.put(`/api/servers/${serverId}/economy/prices`, {
        key,
        name,
        price: Math.round(Number(price.replace(",", ".")) * 100),
        isActive: true,
      });
      toast.notify("Стоимость сохранена", "success");
      setDraft({ key: "", name: "", price: "" });
      invalidate("economy-prices");
    } catch (error) {
      toast.notify(error instanceof Error ? error.message : "Не удалось сохранить", "error");
    }
  };

  const close = async (key: string) => {
    try {
      await api.del(`/api/servers/${serverId}/economy/prices/${encodeURIComponent(key)}`);
      toast.notify("Тип снят с учёта", "success");
      invalidate("economy-prices");
    } catch (error) {
      toast.notify(error instanceof Error ? error.message : "Не удалось снять", "error");
    }
  };

  const current = new Map((prices.data ?? []).map((price) => [price.key, price]));
  const available = options.data ?? [];
  const existing = draft.key ? current.get(draft.key) : undefined;

  return (
    <div className="grid gap-4">
      <Panel
        title="Типы обращений и стоимость"
      >
        <div className="grid gap-3">
          {(prices.data ?? []).length === 0 ? (
            <EmptyState title="Пока пусто" />
          ) : (
            <Table head={["Название", "Раздел", "Действует с", { label: "Стоимость", align: "right" }, ""]}>
              {(prices.data ?? []).map((price) => (
                <Row key={price.id}>
                  <Cell>{price.name}</Cell>
                  <Cell muted nowrap>{price.key}</Cell>
                  <Cell muted nowrap>{formatDate(price.effectiveFrom)}</Cell>
                  <Cell align="right">{money(price.price)}</Cell>
                  <Cell align="right">
                    <Button variant="ghost" onClick={() => void close(price.key)}>
                      Снять с учёта
                    </Button>
                  </Cell>
                </Row>
              ))}
            </Table>
          )}

          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto_auto] sm:items-end">
            <Field label="Раздел">
              <select
                value={draft.key}
                onChange={(e) => {
                  const key = e.target.value;
                  const option = available.find((item) => item.key === key);
                  const priced = current.get(key);

                  setDraft((prev) => ({
                    ...prev,
                    key,
                    name: priced?.name ?? prev.name ?? option?.suggestedName ?? "",
                    price: priced ? String(Number(priced.price) / 100) : prev.price,
                  }));
                }}
              >
                <option value="">— выберите —</option>
                {available.map((option) => (
                  <option key={option.key} value={option.key}>
                    {option.suggestedName}
                    {current.has(option.key) ? " — цена задана" : ""}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Название типа">
              <input
                value={draft.name}
                onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="ОС"
              />
            </Field>
            <Field label="Стоимость">
              <input
                className="w-32"
                value={draft.price}
                onChange={(e) => setDraft((prev) => ({ ...prev, price: e.target.value }))}
                placeholder="10000"
              />
            </Field>
            <Button
              disabled={!draft.key || !draft.name || !draft.price}
              onClick={() => void save(draft.key, draft.name, draft.price)}
            >
              {existing ? "Изменить" : "Добавить"}
            </Button>
          </div>

          {existing && (
            <p className="text-sm text-muted">
              Действующая стоимость — {money(existing.price)}. Новая начнёт
              действовать с момента сохранения; начисления, уже прошедшие по
              прежней цене, не пересчитываются.
            </p>
          )}

          {available.length === 0 && (
            <p className="text-sm text-muted">
              Разделы берутся из настроек парсера: тип, которому не отвечает ни
              один раздел форума, не получит ни одного обращения. Добавьте
              раздел на странице «Парсер».
            </p>
          )}
        </div>
      </Panel>
    </div>
  );
}
// KPI судей.
function Kpi({
  serverId,
  period,
  from,
  to,
}: {
  serverId: string;
  period: string;
  from?: string;
  to?: string;
}) {
  const kpi = useEconomyKpi(serverId, period, from, to);

  if (kpi.isLoading) return <LoadingState />;
  if (kpi.error) return <ErrorState error={kpi.error} />;
  if (!kpi.data) return <EmptyState title="Нет данных" />;

  const data = kpi.data;

  if (data.judges.length === 0) {
    return (
      <Panel>
        <EmptyState title="Пока пусто" />
      </Panel>
    );
  }

  const percent = (value: number | null) =>
    value === null ? "—" : `${Math.round(value * 1000) / 10}%`;

  const duration = (days: number) => {
    if (days <= 0) return "—";
    if (days < 1) return `${Math.max(1, Math.round(days * 24))} ч.`;
    return `${days < 10 ? days.toFixed(1) : Math.round(days)} дн.`;
  };

  return (
    <div className="grid gap-4">
      <div>
        <PeriodNote period={data.period} />
      </div>

      <Panel title="Рейтинг">
        <Table
          head={[
            "#",
            "Судья",
            { label: "KPI", align: "right" },
            { label: "Исков", align: "right" },
            { label: "Принято", align: "right" },
            { label: "Без движения", align: "right" },
            { label: "Отказано", align: "right" },
            { label: "Ср. срок", align: "right" },
            { label: "Нагрузка", align: "right" },
            { label: "Качество", align: "right" },
            { label: "Срочность", align: "right" },
          ]}
        >
          {data.judges.map((judge) => (
            <Row key={judge.memberId}>
              <Cell muted>{judge.rank ?? "—"}</Cell>
              <Cell><MemberChip serverId={serverId} memberId={judge.memberId} name={judge.displayName} /></Cell>
              <Cell align="right">
                {judge.kpi.percent === null ? <Tag>Нет данных</Tag> : `${judge.kpi.percent}%`}
              </Cell>
              <Cell muted align="right">{judge.counters.judgeClaims}</Cell>
              <Cell muted align="right">{judge.counters.accepted}</Cell>
              <Cell muted align="right">{judge.counters.returned}</Cell>
              <Cell muted align="right">{judge.counters.rejected}</Cell>
              <Cell muted nowrap align="right">{duration(judge.counters.averageDays)}</Cell>
              <Cell muted align="right">{percent(judge.kpi.load)}</Cell>
              <Cell muted align="right">{percent(judge.kpi.accept)}</Cell>
              <Cell muted align="right">{percent(judge.kpi.time)}</Cell>
            </Row>
          ))}
        </Table>
      </Panel>
    </div>
  );
}

type SubmissionKind = "rehabilitation" | "parole";

interface SubmissionItem {
  id: string;
  amount: string;
  employeeNickname: string;
  subjectNickname: string;
  subjectPassport?: string | null;
  documentUrl?: string | null;
  createdAt: string;
  operationStatus: string | null;
}

const SUBMISSION_KINDS: { value: SubmissionKind; label: string }[] = [
  { value: "rehabilitation", label: "Юр. реабилитация" },
  { value: "parole", label: "УДО" },
];

// Заявки /юр и /удо.
function Submissions({ serverId }: { serverId: string }) {
  const [kind, setKind] = useUrlParam<SubmissionKind>("kind", SUBMISSION_KINDS.map((k) => k.value), "rehabilitation");
  const [editing, setEditing] = useState<{ id: string; amount: string } | null>(null);
  const [removing, setRemoving] = useState<SubmissionItem | null>(null);
  const [busy, setBusy] = useState(false);

  const client = useQueryClient();
  const { notify } = useToast();
  const key = ["submissions", serverId, kind];

  const items = useQuery({
    queryKey: key,
    queryFn: () => api.get<{ items: SubmissionItem[] }>(`/api/servers/${serverId}/submissions/${kind}`),
  });

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try {
      await action();
      await client.invalidateQueries({ queryKey: key });
      await client.invalidateQueries({ queryKey: ["economy", serverId] });
      notify(success);
      setEditing(null);
      setRemoving(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось сохранить изменения", "error");
    } finally {
      setBusy(false);
    }
  };

  if (items.isLoading) return <LoadingState />;
  if (items.isError) return <ErrorState error={items.error} />;

  const rows = items.data?.items ?? [];

  return (
    <div className="space-y-4">
      <SegmentedControl value={kind} options={SUBMISSION_KINDS} onChange={setKind} />

      <Panel>
        {rows.length === 0 ? (
          <EmptyState title="Пока пусто" />
        ) : (
          <Table
            head={[
              "Судья",
              "Кому",
              "Доказательства",
              "Сумма",
              "Заведена",
              "Учёт",
              "",
            ]}
          >
            {rows.map((row: SubmissionItem) => (
              <Row key={row.id}>
                <Cell nowrap>{row.employeeNickname}</Cell>
                <Cell muted>{row.subjectPassport ? `${row.subjectNickname} | ${row.subjectPassport}` : row.subjectNickname}</Cell>
                <Cell nowrap>
                  {row.documentUrl ? (
                    <a
                      href={row.documentUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="segmented-option hover:text-accent"
                    >
                      Открыть
                    </a>
                  ) : (
                    "—"
                  )}
                </Cell>
                <Cell nowrap>
                  {editing && editing.id === row.id ? (
                    <input
                      type="number"
                      className="w-32"
                      value={editing.amount}
                      autoFocus
                      onChange={(e) => setEditing({ id: row.id, amount: e.target.value })}
                    />
                  ) : (
                    money(Math.round(Number(row.amount) * 100))
                  )}
                </Cell>
                <Cell muted nowrap>{formatDate(row.createdAt)}</Cell>
                <Cell>
                  {row.operationStatus === "POSTED" ? (
                    <Tag tone="ok">учитывается</Tag>
                  ) : (
                    <Tag tone="warn">не учитывается</Tag>
                  )}
                </Cell>
                <Cell align="right">
                  {editing && editing.id === row.id ? (
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                        Отмена
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy || !editing.amount}
                        onClick={() =>
                          void run(
                            () =>
                              api.patch(`/api/servers/${serverId}/submissions/${kind}/${row.id}`, {
                                amount: Math.round(Number(editing!.amount) * 100),
                              }),
                            "Сумма изменена",
                          )
                        }
                      >
                        {busy ? "Сохраняем…" : "Сохранить"}
                      </Button>
                    </div>
                  ) : (
                    <div className="flex justify-end gap-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setEditing({ id: row.id, amount: String(Number(row.amount)) })
                        }
                      >
                        Изменить
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setRemoving(row)}>
                        Удалить
                      </Button>
                    </div>
                  )}
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </Panel>

      <ConfirmDialog
        open={removing !== null}
        title={`Снять заявку на ${removing?.subjectNickname ?? ""} с учёта?`}
        confirmLabel="Снять с учёта"
        onCancel={() => setRemoving(null)}
        onConfirm={() =>
          void run(
            () => api.del(`/api/servers/${serverId}/submissions/${kind}/${removing!.id}`),
            "Заявка снята с учёта",
          )
        }
      />
    </div>
  );
}
