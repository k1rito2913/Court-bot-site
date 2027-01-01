import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { UserChip } from "@court/ui/user-chip";
import { api, useInvalidate } from "../../api/hooks";
import { useUrlText } from "../../api/url-state";
import { useToast } from "../../components/Toast";
import { Button, Cell, ConfirmDialog, EmptyState, ErrorState, LoadingState, Modal, Pagination, Row, Table, Tag } from "../../components/ui";
import { answerText, formatDateTime, uploadUrl, useFormResponses, type FormItem, type FormResponseItem, type StoredAnswer } from "./model";

const PER_PAGE_OPTIONS = [10, 20, 50, 100];

// Ответы на форму: список и просмотр одного ответа.
export function FormResponses({ serverId, form }: { serverId: string; form: FormItem }) {
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [openId, setOpenId] = useUrlText("response");
  const responses = useFormResponses(serverId, form.id, page, perPage);

  const listed = responses.data?.items.find((item) => item.id === openId) ?? null;
  // Ответ открыт по ссылке и не попал на текущую страницу — читаем его отдельно.
  const single = useQuery({
    queryKey: ["forms", serverId, form.id, "response", openId],
    queryFn: () => api.get<FormResponseItem>(`/api/servers/${serverId}/forms/${form.id}/responses/${openId}`),
    enabled: Boolean(openId) && !listed && !responses.isLoading,
    retry: false,
  });
  const opened = listed ?? (openId ? (single.data ?? null) : null);

  if (responses.isLoading) return <LoadingState />;
  if (responses.isError) return <ErrorState error={responses.error} onRetry={() => void responses.refetch()} />;

  const data = responses.data!;
  const pages = Math.max(1, Math.ceil(data.total / perPage));

  return (
    <>
      {data.total === 0 ? (
        <section className="card">
          <EmptyState
            title="Ответов пока нет"
            hint={
              form.fields.some((field) => field.type !== "info")
                ? "Поделитесь ссылкой — новые ответы появятся здесь."
                : "Сначала добавьте в форму вопросы, затем поделитесь ссылкой."
            }
          />
        </section>
      ) : (
        <>
          <Table head={["Автор", "Ответ", "Отправлен", null]}>
            {data.items.map((item) => (
              <Row key={item.id} onClick={() => setOpenId(item.id)}>
                <Cell nowrap>
                  <Author author={item.author} />
                </Cell>
                <Cell muted>
                  <span className="line-clamp-2 w-[clamp(8rem,22vw,44rem)] break-words">{preview(item.answers)}</span>
                </Cell>
                <Cell nowrap muted>
                  {formatDateTime(item.createdAt)}
                </Cell>
                <Cell align="right" nowrap>
                  <span className="inline-flex items-center gap-2">
                    <DeliveryTag item={item} />
                    <button type="button" className="btn btn-secondary btn-compact" onClick={() => setOpenId(item.id)}>
                      Открыть
                    </button>
                  </span>
                </Cell>
              </Row>
            ))}
          </Table>
          {data.total > PER_PAGE_OPTIONS[0]! && (
            <Pagination
              page={page}
              pages={pages}
              perPage={perPage}
              perPageOptions={PER_PAGE_OPTIONS}
              onPage={setPage}
              onPerPage={(next) => {
                setPerPage(next);
                setPage(1);
              }}
            />
          )}
        </>
      )}

      {openId && (
        <ResponseDialog
          serverId={serverId}
          form={form}
          response={opened}
          missing={single.isError}
          onClose={() => setOpenId("")}
          onDeleted={() => {
            setOpenId("");
            if (data.items.length === 1 && page > 1) setPage(page - 1);
          }}
        />
      )}
    </>
  );
}

// Первые заполненные ответы одной строкой.
function preview(answers: StoredAnswer[]): string {
  const parts = answers
    .map((answer) => (answer.type === "image" ? (answer.value ? "изображение" : "") : answerText(answer)))
    .filter(Boolean)
    .slice(0, 3);
  return parts.length ? parts.join(" · ") : "Пустой ответ";
}

function Author({ author }: { author: FormResponseItem["author"] }) {
  return <UserChip user={author} fallback="Без авторизации" />;
}

function DeliveryTag({ item }: { item: FormResponseItem }) {
  if (item.deliveryStatus === "FAILED") {
    return (
      <span title={item.deliveryError ?? undefined}>
        <Tag tone="danger">не дошёл в Discord</Tag>
      </span>
    );
  }
  if (item.deliveryStatus === "PENDING") return <Tag>отправляется</Tag>;
  return null;
}

function ResponseDialog({
  serverId,
  form,
  response,
  missing,
  onClose,
  onDeleted,
}: {
  serverId: string;
  form: FormItem;
  response: FormResponseItem | null;
  missing: boolean;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const invalidate = useInvalidate(serverId);
  const { notify } = useToast();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const base = `/api/servers/${serverId}/forms/${form.id}/responses`;

  const remove = async (): Promise<void> => {
    if (!response) return;
    setBusy(true);
    try {
      await api.del(`${base}/${response.id}`);
      invalidate("forms");
      notify("Ответ удалён");
      onDeleted();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось удалить ответ", "error");
    } finally {
      setBusy(false);
    }
  };

  const resend = async (): Promise<void> => {
    if (!response) return;
    setBusy(true);
    try {
      const result = await api.post<{ ok: boolean; deliveryError: string | null }>(`${base}/${response.id}/resend`);
      invalidate("forms");
      if (result.ok) notify("Ответ отправлен в Discord");
      else notify(`Не удалось отправить в Discord${result.deliveryError ? `: ${result.deliveryError}` : ""}`, "error");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось отправить в Discord", "error");
    } finally {
      setBusy(false);
    }
  };

  if (confirming) {
    return (
      <ConfirmDialog
        open
        title="Удалить ответ?"
        description="Ответ и прикреплённые к нему изображения будут удалены из панели. Сообщение в Discord останется."
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          void remove();
        }}
      />
    );
  }

  const canResend = response && (response.deliveryStatus === "FAILED" || response.deliveryStatus === "PENDING");

  return (
    <Modal
      open
      size="lg"
      title={form.title}
      onClose={onClose}
      footer={
        response ? (
          <>
            <span className="mr-auto">
              <Button variant="ghost" disabled={busy} onClick={() => setConfirming(true)}>
                Удалить
              </Button>
            </span>
            {canResend && (
              <Button disabled={busy} onClick={() => void resend()}>
                Отправить в Discord повторно
              </Button>
            )}
            <Button variant="primary" onClick={onClose}>
              Закрыть
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Закрыть</Button>
        )
      }
    >
      {!response ? (
        missing ? (
          <EmptyState title="Ответ не найден" hint="Возможно, его уже удалили." />
        ) : (
          <LoadingState />
        )
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-rule pb-4">
            <Author author={response.author} />
            <span className="caption">{formatDateTime(response.createdAt)}</span>
          </div>

          {response.deliveryStatus === "FAILED" && (
            <p className="alert alert-warn m-0">Ответ не дошёл в Discord{response.deliveryError ? ` — ${response.deliveryError}` : ""}. В панели он сохранён.</p>
          )}

          {response.answers.length === 0 ? (
            <p className="m-0 text-muted">В ответе нет заполненных полей.</p>
          ) : (
            <dl className="m-0 flex flex-col gap-4">
              {response.answers.map((answer) => (
                <div key={answer.fieldId}>
                  <dt className="caption [overflow-wrap:anywhere]">{answer.label}</dt>
                  <dd className="m-0 mt-1">
                    <AnswerValueView answer={answer} />
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
    </Modal>
  );
}

function AnswerValueView({ answer }: { answer: StoredAnswer }) {
  if (answer.type === "image" && typeof answer.value === "string") {
    return (
      <a href={uploadUrl(answer.value)} target="_blank" rel="noreferrer" title="Открыть в полном размере" className="inline-block">
        <img src={uploadUrl(answer.value)} alt={`Изображение: ${answer.label}`} loading="lazy" className="max-h-80 max-w-full rounded-lg border border-rule bg-inset object-contain" />
      </a>
    );
  }
  const text = answerText(answer);
  if (!text) return <span className="text-faint">Нет ответа</span>;
  if (Array.isArray(answer.value)) {
    return (
      <span className="flex flex-wrap gap-1.5">
        {answer.value.map((item) => (
          <Tag key={item}>{item}</Tag>
        ))}
      </span>
    );
  }
  return <span className="doc-text block text-ink">{linkify(text)}</span>;
}

const URL_PATTERN = /(https?:\/\/[^\s<>"']+)/g;

// Ссылки в ответе делаем кликабельными: в ответах часто присылают документы.
function linkify(text: string) {
  return text.split(URL_PATTERN).map((part, index) =>
    index % 2 === 1 ? (
      <a key={index} href={part} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-accent">
        {part}
      </a>
    ) : (
      part
    ),
  );
}
