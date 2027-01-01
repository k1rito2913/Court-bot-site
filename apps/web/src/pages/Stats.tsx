import { usePageTitle, useUrlParam } from "../api/url-state";
import { Fragment, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, useInvalidate, useMe, useReports, useStats, useWorkedCases } from "../api/hooks";
import { publicUrl } from "../api/client";
import { MemberChip } from "../components/MemberChip";
import { useToast } from "../components/Toast";
import type { ReportItem } from "../api/types";
import {
  Button,
  Cell,
  Checkbox,
  ConfirmDialog,
  ErrorState,
  Field,
  JudgeCaseList,
  LoadingState,
  Metric,
  Modal,
  PageHeader,
  Pagination,
  Panel,
  Row,
  SegmentedControl,
  StatusDot,
  Table,
  Tag,
  formatDate,
} from "../components/ui";

const PERIODS = [
  { value: "week" as const, label: "Неделя" },
  { value: "month" as const, label: "Месяц" },
];

// Отчётность.
export default function Stats({ serverId }: { serverId: string }) {
  const [period, setPeriod] = useUrlParam("period", ["week", "month"] as const, "week");
  usePageTitle("Отчётность");
  const [openJudge, setOpenJudge] = useState<string | null>(null);
  const [showJudgeCases, setShowJudgeCases] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const worked = useWorkedCases(serverId, period);
  const navigate = useNavigate();
  const [workedPageNo, setWorkedPageNo] = useState(1);
  const [workedPerPage, setWorkedPerPage] = useState(20);
  const [editingReport, setEditingReport] = useState<ReportItem | null>(null);
  const [deletingReport, setDeletingReport] = useState<ReportItem | null>(null);
  const stats = useStats(serverId, period);
  const reports = useReports(serverId);
  const invalidate = useInvalidate(serverId);
  const { notify } = useToast();
  const me = useMe();

  const canPublish = Boolean(
    me.data?.servers.find((s) => s.id === serverId)?.scopes.includes("reports.publish"),
  );

  const publish = async (): Promise<void> => {
    try {
      const report = await api.post<{ slug: string }>(`/api/servers/${serverId}/reports`, {
        period,
        showJudgeCases,
      });
      invalidate("reports");
      notify("Отчёт опубликован");
      window.open(publicUrl(`/report/${report.slug}`, me.data?.access.siteUrl), "_blank", "noopener");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось опубликовать отчёт", "error");
    }
  };

  if (stats.isLoading) return <LoadingState />;
  if (stats.isError) return <ErrorState error={stats.error} onRetry={() => void stats.refetch()} />;
  if (!stats.data) return null;

  const { totals, judges, byStatus } = stats.data;

  const workedAll = worked.data ?? [];
  const workedPages = Math.max(1, Math.ceil(workedAll.length / workedPerPage));
  const currentPage = Math.min(workedPageNo, workedPages);
  const workedPage = workedAll.slice((currentPage - 1) * workedPerPage, currentPage * workedPerPage);

  return (
    <>
      <PageHeader
        title="Отчётность"
        description="Создавайте отчёты о работе с обращениями. Анализируйте результаты и отслеживайте динамику работы"
        actions={
          <>
            <SegmentedControl value={period} options={PERIODS} onChange={setPeriod} />
            {canPublish && <Button onClick={() => setPublishing(true)}>Опубликовать отчёт</Button>}
          </>
        }
      />

      <PublishReportDialog
        open={publishing}
        showJudgeCases={showJudgeCases}
        onShowJudgeCasesChange={setShowJudgeCases}
        onClose={() => setPublishing(false)}
        onPublish={async () => {
          setPublishing(false);
          await publish();
        }}
      />

      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-center">
          <Metric label="Поступило новых" value={totals.received} />
          <Metric label="Взято в работу" value={totals.accepted} />
          <Metric label="Закрыто" value={totals.resolved + totals.rejected} />
        </div>

        <Panel
          title="По судьям"
          flush
        >
          {judges.length === 0 ? (
            <p className="px-4 py-5 text-muted text-center">Пока пусто</p>
          ) : (
            <Table head={["Судья", "В работе", "Рассмотрено", "Отклонено"]}>
              {judges.map((judge) => (
                <Fragment key={judge.memberId}>
                  <Row
                    onClick={() =>
                      setOpenJudge(openJudge === judge.memberId ? null : judge.memberId)
                    }
                  >
                    <Cell><MemberChip serverId={serverId} memberId={judge.memberId} name={judge.displayName} /></Cell>
                    <Cell muted>{judge.assigned}</Cell>
                    <Cell muted>{judge.resolved}</Cell>
                    <Cell muted>{judge.rejected}</Cell>
                  </Row>

                  {openJudge === judge.memberId && (
                    <tr>
                      <td colSpan={4} className="bg-inset px-4 py-4">
                        <div className="grid gap-6 lg:grid-cols-2">
                          <JudgeCaseList
                            title="Рассмотрел за период"
                            cases={judge.decidedCases}
                            empty="Пусто."
                            withDates
                          />
                          <JudgeCaseList
                            title="Сейчас на рассмотрении"
                            cases={judge.openCases}
                            empty="Свободен — активных обращений нет."
                          />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </Table>
          )}
        </Panel>

        <Panel title="По статусам">
          {byStatus.length === 0 ? (
            <p className="text-muted">Пока пусто</p>
          ) : (
            <ul className="space-y-2">
              {byStatus.map((status) => (
                <li key={status.name} className="flex items-center gap-1.5">
                  <StatusDot name={status.name} stage={status.stage} />
                  <span className="tabular-nums text-muted"> -  {status.count}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Обращения" description="Над которыми велась работа за период" flush>
          {worked.isLoading ? (
            <div className="p-4">
              <LoadingState />
            </div>
          ) : worked.isError ? (
            <div className="p-4">
              <ErrorState error={worked.error} onRetry={() => void worked.refetch()} />
            </div>
          ) : (worked.data ?? []).length === 0 ? (
            <p className="px-4 py-5 text-muted text-center">Пока пусто</p>
          ) : (
            <Table head={["Тема", "Статус", "Состав", { label: "Активность", align: "right" }]}>
              {workedPage.map((row) => (
                <Row
                  key={row.id}
                  onClick={(e) => (e.ctrlKey || e.metaKey ? window.open(`/cases/${row.id}`, "_blank") : navigate(`/cases/${row.id}`))}
                >
                  <Cell>
                    <span className="text-ink">{row.title}</span>
                  </Cell>
                  <Cell nowrap>
                    {row.status ? <StatusDot name={row.status.name} stage={row.status.stage} /> : <span className="text-muted">не задан</span>}
                  </Cell>
                  <Cell muted>{row.judges.length ? <span className="flex flex-wrap gap-x-3 gap-y-1">{row.judges.map((judge) => <MemberChip key={judge} serverId={serverId} name={judge} />)}</span> : "не назначен"}</Cell>
                  <Cell muted nowrap align="right">
                    {formatDate(row.lastActivityAt)}
                  </Cell>
                </Row>
              ))}
            </Table>
          )}
        </Panel>

        {(worked.data ?? []).length > 0 && (
          <Pagination
            page={Math.min(workedPageNo, workedPages)}
            pages={workedPages}
            perPage={workedPerPage}
            onPage={setWorkedPageNo}
            onPerPage={(value) => {
              setWorkedPerPage(value);
              setWorkedPageNo(1);
            }}
          />
        )}

        <Panel title="Опубликованные" flush>
          {(reports.data ?? []).length === 0 ? (
            <p className="px-4 py-5 text-muted text-center">Пока пусто</p>
          ) : (
            <Table head={["Отчёт", "Период", "Статус", null]}>
              {(reports.data ?? []).map((report) => (
                <Row
                  key={report.id}
                  onClick={() => window.open(publicUrl(`/report/${report.slug}`, me.data?.access.siteUrl), "_blank", "noopener")}
                >
                  <Cell>
                    <span className="text-ink">{report.title}</span>
                  </Cell>
                  <Cell muted>
                    <span className="block whitespace-nowrap">с {formatDate(report.periodFrom)}</span>
                    <span className="block whitespace-nowrap">по {formatDate(report.periodTo)}</span>
                  </Cell>
                  <Cell nowrap>{report.unpublishedAt ? <Tag tone="warn">Снят с публикации</Tag> : <Tag tone="ok">Опубликован</Tag>}</Cell>
                  <Cell align="right" nowrap>
                    {canPublish && (
                      <span className="inline-flex gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            const published = Boolean(report.unpublishedAt);
                            try {
                              await api.post(`/api/servers/${serverId}/reports/${report.id}/publication`, { published });
                              invalidate("reports");
                              notify(published ? "Отчёт опубликован" : "Отчёт снят с публикации");
                            } catch (err) {
                              notify(err instanceof Error ? err.message : "Не удалось изменить публикацию", "error");
                            }
                          }}
                        >
                          {report.unpublishedAt ? "Опубликовать" : "Снять с публикации"}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditingReport(report)}>
                          Изменить
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setDeletingReport(report)}>
                          Удалить
                        </Button>
                      </span>
                    )}
                  </Cell>
                </Row>
              ))}
            </Table>
          )}
        </Panel>

        {editingReport && (
          <ReportEditor
            serverId={serverId}
            report={editingReport}
            onClose={() => setEditingReport(null)}
            onSaved={() => {
              setEditingReport(null);
              invalidate("reports");
              notify("Отчёт изменён");
            }}
          />
        )}
        <ConfirmDialog
          open={deletingReport !== null}
          title={`Удалить отчёт?`}
          onCancel={() => setDeletingReport(null)}
          onConfirm={async () => {
            try {
              await api.del(`/api/servers/${serverId}/reports/${deletingReport!.id}`);
              invalidate("reports");
              notify("Отчёт удалён");
            } catch (err) {
              notify(err instanceof Error ? err.message : "Не удалось удалить отчёт", "error");
            } finally {
              setDeletingReport(null);
            }
          }}
        />
      </div>
    </>
  );
}

export function ReportEditor({ serverId, report, onClose, onSaved }: { serverId: string; report: ReportItem; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(report.title);
  const [showJudgeCases, setShowJudgeCases] = useState(Boolean(report.showJudgeCases));
  const [refresh, setRefresh] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      open
      title="Изменить отчёт"
      description={`С ${formatDate(report.periodFrom)} по ${formatDate(report.periodTo)} Ссылка остаётся прежней.`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button
            variant="primary"
            disabled={!title.trim() || saving}
            onClick={async () => {
              setSaving(true);
              setError(null);
              try {
                await api.patch(`/api/servers/${serverId}/reports/${report.id}`, { title: title.trim(), showJudgeCases, refresh });
                onSaved();
              } catch (err) {
                setError(err instanceof Error ? err.message : "Не удалось сохранить отчёт");
              } finally {
                setSaving(false);
              }
            }}
          >
            {saving ? "Сохраняем…" : "Сохранить"}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <Field label="Название">
          <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-ink">
          <input type="checkbox" checked={showJudgeCases} onChange={(e) => setShowJudgeCases(e.target.checked)} />
          Показывать перечни дел каждого судьи
        </label>
        <label className="flex items-center gap-2 text-ink">
          <input type="checkbox" checked={refresh} onChange={(e) => setRefresh(e.target.checked)} />
          Обновить данные отчёта за тот же период
        </label>
        {error && <p className="text-[0.8125rem] text-danger">{error}</p>}
      </div>
    </Modal>
  );
}

export function PublishReportDialog({
  open,
  showJudgeCases,
  onShowJudgeCasesChange,
  onClose,
  onPublish,
}: {
  open: boolean;
  showJudgeCases: boolean;
  onShowJudgeCasesChange: (value: boolean) => void;
  onClose: () => void;
  onPublish: () => void | Promise<void>;
}) {
  return (
    <Modal
      open={open}
      title="Опубликовать отчёт"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="primary" onClick={() => void onPublish()}>
            Опубликовать
          </Button>
        </>
      }
    >
      <Checkbox
        checked={showJudgeCases}
        label="Показывать рассмотренные исковые заявления судьёй"
        hint="Перечень дел каждого судьи попадёт в публичный отчёт."
        onChange={onShowJudgeCasesChange}
      />
    </Modal>
  );
}
