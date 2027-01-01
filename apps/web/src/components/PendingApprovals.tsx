import { Link } from "react-router-dom";
import { api, useApprovals, useInvalidate, useMe } from "../api/hooks";
import { useToast } from "./Toast";
import { Button, Panel, StatusDot } from "./ui";

// Решения, которые ждут ПВС или ЗПВС. Пустой список не показываем.
export function PendingApprovals({ serverId }: { serverId: string }) {
  const approvals = useApprovals(serverId);
  const invalidate = useInvalidate(serverId);
  const { notify } = useToast();
  const me = useMe();

  const canDecide = Boolean(me.data?.servers.find((s) => s.id === serverId)?.scopes.includes("approvals.decide"));
  const pending = approvals.data ?? [];
  if (pending.length === 0) return null;

  const decide = async (id: string, approved: boolean): Promise<void> => {
    try {
      await api.post(`/api/servers/${serverId}/approvals/${id}`, { approved });
      invalidate("approvals", "cases", "case");
      notify(approved ? "Решение подтверждено" : "Решение отклонено");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось сохранить решение", "error");
    }
  };

  return (
    <div className="mb-4">
    <Panel
      title="Ждут подтверждения"
      description="Окончательное решение вступает в силу после подтверждения ПВС или ЗПВС."
      flush
    >
      <ul className="divide-y divide-rule">
        {pending.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <span className="min-w-0 flex-1">
              <Link to={`/cases/${item.case.id}`} className="block truncate text-ink underline-offset-2 hover:underline">
                {item.case.title}
              </Link>
              <span className="mt-0.5 flex flex-wrap items-center gap-2 text-muted">
                <StatusDot name={item.status.name} stage={item.status.stage} />
                <span>запросил {item.requestedBy}</span>
              </span>
            </span>

            {canDecide && (
              <span className="flex shrink-0 gap-2">
                <Button variant="primary" size="sm" onClick={() => void decide(item.id, true)}>
                  Подтвердить
                </Button>
                <Button variant="danger" size="sm" onClick={() => void decide(item.id, false)}>
                  Отклонить
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </Panel>
    </div>
  );
}
