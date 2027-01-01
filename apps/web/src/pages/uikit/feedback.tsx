import { Spinner } from "../../components/doc/ServerSheet";
import { useToast } from "../../components/Toast";
import { Button, EmptyState, ErrorState, LoadingState } from "../../components/ui";
import { Example, Examples } from "./kit";
import type { KitItem } from "./types";

function SpinnerItem() {
  return (
    <Example code="<Spinner /> — components/doc/ServerSheet.tsx">
      <span className="text-muted">
        <Spinner />
      </span>
    </Example>
  );
}

function AlertItem() {
  return (
    <div className="grid gap-8">
      <Examples>
        <Example title="Предупреждение — сайт и панель" code="alert alert-warn · и под формами, и на страницах">
          <div className="alert alert-warn w-full">
            <span>
              <b>Заголовок</b>
              Текст предупреждения
            </span>
          </div>
        </Example>
        <Example title="Ошибка — сайт и панель" code="alert alert-danger">
          <div className="alert alert-danger w-full">
            <span>
              <b>Заголовок</b>
              Текст ошибки
            </span>
          </div>
        </Example>
      </Examples>
    </div>
  );
}

function StatesItem() {
  return (
    <Examples>
      <Example title="Загрузка" code="<LoadingState label /> · state-spinner">
        <div className="w-full">
          <LoadingState />
        </div>
      </Example>
      <Example title="Пусто" code="<EmptyState title hint action /> · state-title, state-text">
        <div className="w-full">
          <EmptyState title="Пока пусто" hint="Здесь появятся записи" action={<Button size="sm">Действие</Button>} />
        </div>
      </Example>
      <Example title="Ошибка" code="<ErrorState error onRetry /> · state state-error">
        <div className="w-full">
          <ErrorState error={new Error("Текст ошибки от сервера")} onRetry={() => undefined} />
        </div>
      </Example>
    </Examples>
  );
}

function ToastItem() {
  const { notify } = useToast();
  const tones = [
    { tone: "toast-ok", text: "Сохранено" },
    { tone: "toast-info", text: "Документ отправлен на подпись" },
    { tone: "toast-error", text: "Не удалось сохранить" },
  ];
  return (
    <Examples>
      <Example title="Тоны" code="toast toast-ok | toast-info | toast-error">
        <div className="grid w-full max-w-[26rem] gap-2">
          {tones.map(({ tone, text }) => (
            <div key={tone} className={`toast ${tone}`}>
              <span className="toast-text">{text}</span>
              <button type="button" className="toast-close" aria-label="Закрыть сообщение">
                ✕
              </button>
            </div>
          ))}
        </div>
      </Example>
      <Example title="Всплывающее" code='const { notify } = useToast(); notify("…") · notify("…", "error")'>
        <Button onClick={() => notify("Сохранено")}>Показать уведомление</Button>
        <Button variant="danger" onClick={() => notify("Не удалось сохранить", "error")}>
          Показать ошибку
        </Button>
      </Example>
    </Examples>
  );
}

export const FEEDBACK: KitItem[] = [
  { id: "spinner", name: "Spinner", Component: SpinnerItem },
  { id: "states", name: "States", Component: StatesItem },
  { id: "alert", name: "Alert", Component: AlertItem },
  { id: "toast", name: "Toast", Component: ToastItem },
];

