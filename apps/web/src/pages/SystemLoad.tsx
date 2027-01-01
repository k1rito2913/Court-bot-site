import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api/client";
import { Cell, ErrorState, LoadingState, Panel, Row, Table, Tag, formatDate } from "../components/ui";
import { MOSCOW_TZ } from "../moscow";

export type Sample = { at: string; cpu: number; mem: number };
type ProcessLoad = {
  service: string;
  state: "running" | "stopped" | "unknown";
  instance: string | null;
  startedAt: string | null;
  lastSeenAt: string | null;
  cpuPercent: number | null;
  rssMb: number | null;
  heapMb: number | null;
  loopLagMs: number | null;
};
type SystemLoadData = {
  checkedAt: string;
  sampleSeconds: number;
  host: {
    hostname: string;
    platform: string;
    cores: number;
    cpuPercent: number | null;
    loadAverage: number[] | null;
    memoryTotalMb: number;
    memoryUsedMb: number;
    disk: { totalMb: number; freeMb: number } | null;
    uptimeSeconds: number;
  };
  history: Sample[];
  processes: ProcessLoad[];
  render: {
    renders15m: number;
    failed15m: number;
    avgMs: number | null;
    maxMs: number | null;
    running: number;
    waiting: number;
    concurrency: number | null;
    lastAt: string | null;
  } | null;
  feedPending: number | null;
  database: { sizeMb: number; imagesMb: number; connections: number } | null;
};

const PROCESS_LABELS: Record<string, string> = { api: "API панели", site: "Общий сайт", bot: "Бот Discord", worker: "Воркер" };
const STATE_VIEW = {
  running: { label: "Работает", tone: "ok" },
  stopped: { label: "Не работает", tone: "danger" },
  unknown: { label: "Нет данных", tone: "neutral" },
} as const;

const level = (percent: number | null) => (percent === null ? null : percent >= 92 ? "danger" : percent >= 80 ? "warn" : null);
const LEVEL_LABEL = { warn: "Высокая", danger: "Критическая" } as const;

const size = (megabytes: number) => (megabytes >= 1024 ? `${(megabytes / 1024).toFixed(1).replace(".", ",")} ГБ` : `${megabytes} МБ`);
const share = (value: number) => `${String(Math.round(value * 10) / 10).replace(".", ",")}%`;
const seconds = (ms: number | null) => (ms === null ? "—" : ms >= 1000 ? `${(ms / 1000).toFixed(1).replace(".", ",")} с` : `${ms} мс`);
const clock = (iso: string) => new Date(iso).toLocaleTimeString("ru-RU", { timeZone: MOSCOW_TZ });

function uptime(total: number): string {
  if (total < 3_600) return `${Math.max(1, Math.floor(total / 60))} мин`;
  if (total < 86_400) return `${Math.floor(total / 3_600)} ч ${Math.floor((total % 3_600) / 60)} мин`;
  return `${Math.floor(total / 86_400)} д ${Math.floor((total % 86_400) / 3_600)} ч`;
}

export function Trend({ samples, pick, label }: { samples: Sample[]; pick: (sample: Sample) => number; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  if (samples.length < 2) return <div className="trend-empty">График появится через минуту</div>;

  const x = (index: number) => (index / (samples.length - 1)) * 100;
  const y = (value: number) => 100 - Math.min(100, Math.max(0, value));
  const line = samples.map((sample, index) => `${index ? "L" : "M"}${x(index).toFixed(2)},${y(pick(sample)).toFixed(2)}`).join(" ");
  const shown = hover === null ? null : samples[hover]!;

  return (
    <div>
      <div
        className="trend"
        role="img"
        aria-label={`${label} за последние 15 минут: сейчас ${share(pick(samples[samples.length - 1]!))}`}
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
          setHover(Math.round(ratio * (samples.length - 1)));
        }}
        onPointerLeave={() => setHover(null)}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
          <line x1="0" x2="100" y1="50" y2="50" stroke="var(--color-rule)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          <line x1="0" x2="100" y1="100" y2="100" stroke="var(--color-rule)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          <path d={`${line} L100,100 L0,100 Z`} fill="var(--color-info)" opacity="0.12" />
          <path d={line} fill="none" stroke="var(--color-info)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1="0" y2="100" stroke="var(--color-muted)" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
        </svg>
      </div>
      <div className="trend-axis">
        {shown ? (
          <span className="text-muted">
            {clock(shown.at)} — <span className="text-ink">{share(pick(shown))}</span>
          </span>
        ) : (
          <>
            <span>{clock(samples[0]!.at)}</span>
            <span>сейчас</span>
          </>
        )}
      </div>
    </div>
  );
}

export function Meter({ percent }: { percent: number }) {
  const tone = level(percent);
  return (
    <div className="meter" aria-hidden>
      <div
        className={`meter-fill ${tone === "danger" ? "meter-fill-danger" : tone === "warn" ? "meter-fill-warn" : ""}`}
        style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
      />
    </div>
  );
}

export function Tile({ title, value, note, percent, children }: { title: string; value: string; note?: string; percent?: number | null; children?: React.ReactNode }) {
  const tone = level(percent ?? null);
  return (
    <article className="card load-tile">
      <header className="flex items-center justify-between gap-2">
        <span className="load-tile-title">{title}</span>
        {tone && <Tag tone={tone}>{LEVEL_LABEL[tone]}</Tag>}
      </header>
      <div className="load-tile-value">{value}</div>
      {children}
      {note && <div className="load-tile-note">{note}</div>}
    </article>
  );
}

// Нагрузка.
export function SystemLoad() {
  const load = useQuery({
    queryKey: ["system-load"],
    queryFn: () => api.get<SystemLoadData>("/api/system/load"),
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });

  if (load.isLoading) return <LoadingState label="Собираем показатели" />;
  if (load.isError) return <ErrorState error={load.error} onRetry={() => void load.refetch()} />;
  if (!load.data) return null;

  const { host, history, processes, render, database, feedPending } = load.data;
  const memoryPercent = (host.memoryUsedMb / host.memoryTotalMb) * 100;
  const diskPercent = host.disk ? ((host.disk.totalMb - host.disk.freeMb) / host.disk.totalMb) * 100 : null;
  const projectMemory = processes.reduce((sum, item) => sum + (item.rssMb ?? 0), 0);

  return (
    <div className="flex flex-col gap-4">
      <p className="caption">
        Сервер {host.hostname} · работает {uptime(host.uptimeSeconds)} · показатели сервера сняты там, где запущен API, раз в {load.data.sampleSeconds} секунд · обновлено{" "}
        {formatDate(load.data.checkedAt)}
      </p>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3">
        <Tile
          title="Процессор"
          value={host.cpuPercent === null ? "—" : share(host.cpuPercent)}
          percent={host.cpuPercent}
          note={`Ядер: ${host.cores}${host.loadAverage ? ` · средняя очередь за 1 / 5 / 15 мин: ${host.loadAverage.map((v) => String(v).replace(".", ",")).join(" / ")}` : ""}`}
        >
          <Trend samples={history} pick={(sample) => sample.cpu} label="Загрузка процессора" />
        </Tile>
        <Tile title="Память" value={share(memoryPercent)} percent={memoryPercent} note={`Занято ${size(host.memoryUsedMb)} из ${size(host.memoryTotalMb)} · процессы проекта: ${size(projectMemory)}`}>
          <Trend samples={history} pick={(sample) => sample.mem} label="Занятая память" />
        </Tile>
        <Tile
          title="Диск"
          value={diskPercent === null ? "—" : share(diskPercent)}
          percent={diskPercent}
          note={host.disk ? `Свободно ${size(host.disk.freeMb)} из ${size(host.disk.totalMb)}` : "Не удалось определить"}
        >
          {diskPercent !== null && <Meter percent={diskPercent} />}
        </Tile>
        <Tile
          title="База данных"
          value={database ? size(database.sizeMb) : "—"}
          note={database ? `Из них изображения (листы, печати): ${size(database.imagesMb)} · подключений: ${database.connections}` : "Не удалось определить"}
        />
      </div>

      <Panel title="Процессы проекта" description="Каждый процесс присылает свои показатели раз в 30 секунд. Процессор — в процентах одного ядра, в среднем за эти 30 секунд." flush>
        <Table
          head={[
            "Процесс",
            "Состояние",
            { label: "Процессор", align: "right" },
            { label: "Память", align: "right" },
            { label: "Память JS", align: "right" },
            { label: "Задержка отклика", align: "right" },
            "Запущен",
          ]}
        >
          {processes.map((item) => {
            const state = STATE_VIEW[item.state];
            const lagTone = item.loopLagMs === null ? null : item.loopLagMs >= 1000 ? "danger" : item.loopLagMs >= 200 ? "warn" : null;
            return (
              <Row key={item.service}>
                <Cell nowrap>{PROCESS_LABELS[item.service] ?? item.service}</Cell>
                <Cell>
                  <Tag tone={state.tone}>{state.label}</Tag>
                </Cell>
                <Cell align="right" nowrap>
                  {item.cpuPercent === null ? "—" : share(item.cpuPercent)}
                </Cell>
                <Cell align="right" nowrap>
                  {item.rssMb === null ? "—" : size(item.rssMb)}
                </Cell>
                <Cell align="right" nowrap muted>
                  {item.heapMb === null ? "—" : size(item.heapMb)}
                </Cell>
                <Cell align="right" nowrap>
                  {item.loopLagMs === null ? "—" : lagTone ? <Tag tone={lagTone}>{seconds(item.loopLagMs)}</Tag> : seconds(item.loopLagMs)}
                </Cell>
                <Cell muted nowrap>
                  {item.startedAt ? formatDate(item.startedAt) : "—"}
                </Cell>
              </Row>
            );
          })}
        </Table>
      </Panel>

      <Panel title="Рендер листов" description="Акты и ордера рисует общий сайт в серверном браузере. Показатели — за последние 15 минут.">
        {render ? (
          <dl className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),1fr))] gap-x-6 gap-y-3 m-0 [&_dt]:text-[.8125rem] [&_dt]:text-muted [&_dd]:m-0 [&_dd]:mt-0.5 [&_dd]:text-[1.15rem] [&_dd]:font-semibold [&_dd]:tabular-nums [&_dd]:text-ink">
            <div>
              <dt>Рендеров</dt>
              <dd>{render.renders15m}</dd>
            </div>
            <div>
              <dt>С ошибкой</dt>
              <dd>{render.failed15m ? <span className="text-danger">{render.failed15m}</span> : 0}</dd>
            </div>
            <div>
              <dt>Среднее время</dt>
              <dd>{seconds(render.avgMs)}</dd>
            </div>
            <div>
              <dt>Самый долгий</dt>
              <dd>{seconds(render.maxMs)}</dd>
            </div>
            <div>
              <dt>Рисуется сейчас</dt>
              <dd>
                {render.running}
                {render.concurrency ? <span className="text-[.8125rem] font-normal text-muted"> из {render.concurrency}</span> : null}
              </dd>
            </div>
            <div>
              <dt>Ждут очереди</dt>
              <dd>{render.waiting}</dd>
            </div>
            <div>
              <dt>Ждут отправки в Discord</dt>
              <dd>{feedPending ?? "—"}</dd>
            </div>
            <div>
              <dt>Последний рендер</dt>
              <dd className="!text-[.9rem] !font-normal">{render.lastAt ? formatDate(render.lastAt) : "не было"}</dd>
            </div>
          </dl>
        ) : (
          <p className="text-muted">Сайт не присылает показатели рендера: он не запущен или ещё не обновлён.</p>
        )}
      </Panel>
    </div>
  );
}
