import { usePageTitle } from "../api/url-state";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { api } from "../api/client";
import type { PublishedReport } from "../api/types";
import {
  ErrorState,
  JudgeCaseList,
  LoadingState,
  Metric,
  Panel,
  formatDate,
} from "../components/ui";

// Публичный отчёт.
export default function PublicReport() {
  const { slug } = useParams<{ slug: string }>();

  const report = useQuery({
    queryKey: ["public-report", slug],
    queryFn: () => api.get<PublishedReport & { unpublished?: boolean }>(`/api/public/reports/${slug}`),
    retry: false,
  });
  usePageTitle("Отчёт");

  if (report.isLoading) {
    return (
      <div className="mx-auto max-w-3xl p-10">
        <LoadingState label="Загружаем отчёт" />
      </div>
    );
  }

  if (report.isError || !report.data) {
    return (
      <div className="mx-auto max-w-xl p-10">
        <ErrorState error={report.error ?? new Error("Отчёт не найден или снят с публикации")} />
      </div>
    );
  }

  const data = report.data;

  return (
    <div className="mx-auto max-w-7xl p-4 md:p-5">
      {data.unpublished && (
        <p className="alert alert-warn mb-4">Отчёт снят с публикации — его видят только лидер и заместитель лидера, пока его снова не опубликуют.</p>
      )}
      <header className="border-b border-rule pb-5">
        <h1 className="text-[1.3rem] font-semibold tracking-[-0.011em]">{data.title}</h1>
        <p className="mt-1.5 text-muted flex-wrap gap-x-1">
          <span className="block">с {formatDate(data.period.from)}</span>
          <span className="block">по {formatDate(data.period.to)}</span>
        </p>
      </header>

      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 text-center">
        <Metric label="Поступило новых" value={data.totals.received} />
        <Metric label="Взято в работу" value={data.totals.open} />
        <Metric label="Рассмотрено" value={data.totals.rejected + data.totals.resolved} />
      </div>

      <section className="mt-8">
        <h1 className="mb-3 font-semibold">По судьям</h1>
        {data.judges.length === 0 ? (
          <p className="text-muted text-center">Пусто .-.</p>
        ) : (
          <div className="space-y-4">
            {data.judges.map((judge) => (
              <Panel
                key={judge.memberId}
                title={judge.displayName}
                description={`Рассмотрено ${judge.resolved}, отклонено ${judge.rejected}, в работе ${judge.assigned}`}
              >
                {data.showJudgeCases && (
                  <div className="grid gap-6 lg:grid-cols-2">
                    <JudgeCaseList
                      title="Рассмотрел за период"
                      cases={judge.decidedCases}
                      empty="За период решений нет."
                      withDates
                    />
                    <JudgeCaseList
                      title="Сейчас на рассмотрении"
                      cases={judge.openCases}
                      empty="Активных обращений нет."
                    />
                  </div>
                )}
              </Panel>
            ))}
          </div>
        )}
      </section>

      <section className="mt-8">
        <h1 className="mb-3 font-semibold">Обращения</h1>
        <a className="ui-panel-description">Над которыми велась работа за период</a>
        {data.cases.length === 0 ? (
          <p className="text-muted text-center">Пусто .-.</p>
        ) : (
          <ul className="divide-y divide-rule rounded-md border border-rule bg-panel">
            {data.cases.map((item) => (
              <li key={item.url} className="px-4 py-3">
                <a
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-ink underline-offset-2 hover:underline"
                >
                  {item.title}
                </a>
                <p className="mt-0.5 text-muted">
                  {item.status}
                  {item.judges.length > 0 && `, ${item.judges.join(", ")}`}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
