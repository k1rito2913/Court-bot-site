import { usePageTitle } from "../api/url-state";
import { useParams } from "react-router-dom";
import { useBonusPayout } from "../api/hooks";
import { EmptyState, ErrorState, LoadingState, formatDate } from "../components/ui";

const money = (cents: number): string =>
  `$${(cents / 100).toLocaleString("ru-RU", { maximumFractionDigits: 2 })}`;

export default function BonusSheet() {
  usePageTitle("Список на премии");
  const { id } = useParams<{ id: string }>();
  const payout = useBonusPayout(id ?? "");

  if (!id) return <EmptyState title="Список не указан" />;
  if (payout.isLoading) return <LoadingState />;
  if (payout.error) {
    return (
      <div className="mx-auto max-w-xl p-10">
        <ErrorState error={payout.error} />
      </div>
    );
  }
  if (!payout.data) return <EmptyState title="Список не найден" />;

  const data = payout.data;

  const period =
    data.periodFrom && data.periodTo
      ? `с ${formatDate(data.periodFrom)} по ${formatDate(data.periodTo)}`
      : `от ${formatDate(data.createdAt)}`;

  const transferTotal = data.shares.reduce((sum, share) => sum + share.transferAmount, 0);
  const issued = data.shares.filter((share) => share.issuedAt).length;

  return (
    <div className="max-w-[60rem] my-0 mx-auto pt-8 px-4 pb-12">
      {data.unpublishedAt && (
        <p className="alert alert-warn mb-4">Список снят с публикации.</p>
      )}

      <header className="pt-5 px-5 pb-4 border border-rule rounded-lg bg-panel [&_h1]:mt-1 [&_h1]:text-[1.35rem] [&_h1]:font-semibold [&_h1]:tracking-[-.011em] [&_h1]:text-ink">
        <p className="caption">Список на премии</p>
        <h1>Период {period}</h1>
        {data.comment && <p className="mt-1 text-muted">{data.comment}</p>}
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-3 mt-4 mx-0 mb-0 [&>div]:py-[.6rem] [&>div]:px-3 [&>div]:rounded-md [&>div]:bg-inset [&_dt]:text-[.75rem] [&_dt]:text-muted [&_dd]:mt-[.1rem] [&_dd]:mx-0 [&_dd]:mb-0 [&_dd]:text-[1.05rem] [&_dd]:font-semibold [&_dd]:text-ink [&_dd]:tabular-nums">
          <div>
            <dt>Фонд</dt>
            <dd>{money(data.fundAmount)}</dd>
          </div>
          <div>
            <dt>К переводу</dt>
            <dd>{money(transferTotal)}</dd>
          </div>
          <div>
            <dt>Выдано</dt>
            <dd>
              {issued} из {data.shares.length}
            </dd>
          </div>
        </dl>
      </header>

      <div className="mt-4 overflow-x-auto border border-rule rounded-lg bg-panel [&_table]:w-full [&_table]:border-collapse [&_th]:py-[.6rem] [&_th]:px-[.8rem] [&_th]:text-left [&_th]:text-[.8125rem] [&_th]:font-medium [&_th]:text-muted [&_th]:border-b [&_th]:border-b-rule [&_td]:py-[.65rem] [&_td]:px-[.8rem] [&_td]:border-b [&_td]:border-b-rule [&_td]:text-ink [&_tbody_tr:hover_td]:bg-inset [&_tfoot_td]:border-b-0 [&_tfoot_td]:font-semibold [&_tfoot_td]:bg-inset">
        <table>
          <thead>
            <tr>
              <th>Должность</th>
              <th>Кому</th>
              <th>Паспорт</th>
              <th className="text-right! tabular-nums whitespace-nowrap">Премия</th>
              <th className="text-right! tabular-nums whitespace-nowrap">К переводу</th>
              <th>Статус</th>
            </tr>
          </thead>
          <tbody>
            {data.shares.map((share) => (
              <tr key={share.id}>
                <td className="text-muted!">{share.positionName ?? "—"}</td>
                <td className="font-medium">{share.memberName}</td>
                <td className="text-muted! whitespace-nowrap">{share.passport ?? "—"}</td>
                <td className="text-right! tabular-nums whitespace-nowrap">{money(share.amount)}</td>
                <td className="text-right! tabular-nums whitespace-nowrap">{money(share.transferAmount)}</td>
                <td>{share.issuedAt ? <span className="inline-flex items-center gap-[.35rem] text-[.8125rem] whitespace-nowrap text-ok">Выдано</span> : <span className="inline-flex items-center gap-[.35rem] text-[.8125rem] whitespace-nowrap text-muted">Не выдано</span>}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td />
              <td>Итого</td>
              <td />
              <td className="text-right! tabular-nums whitespace-nowrap">{money(data.fundAmount)}</td>
              <td className="text-right! tabular-nums whitespace-nowrap">{money(transferTotal)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
