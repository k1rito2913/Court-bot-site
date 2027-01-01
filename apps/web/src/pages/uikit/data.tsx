import { useState } from "react";
import { DiscordIcon } from "@court/ui/icons";
import { Cell, JudgeCaseList, Metric, Panel, Row, StatCard, StatusDot, Table } from "../../components/ui";
import { EventCard } from "../Audit";
import { UserChip, UserRow } from "@court/ui/user-chip";
import { Detail } from "../CaseDetail";
import { ChannelLockPanel } from "../Settings";
import { SortHandle } from "../../components/Sortable";
import { ACTIVE_COLUMNS, DiscordLink, InlineInput, StaffTable, StatusMenu, type MemberStatus } from "../Staff";
import { Meter, Tile, Trend, type Sample } from "../SystemLoad";
import { HearingCard } from "../calendar/Popovers";
import { MiniMonth } from "../calendar/Sidebar";
import { DEMO_AUDIT, DEMO_HEARINGS, DEMO_PEOPLE } from "./demo";
import { Example, Examples, Variant } from "./kit";
import type { KitItem } from "./types";

function PanelItem() {
  return (
    <Examples>
      <Example title="С заголовком и действием" code="<Panel title description action />">
        <div className="w-full">
          <Panel title="Состав" description="Пояснение под заголовком" action={<button type="button" className="btn btn-compact btn-primary">Действие</button>}>
            <p className="text-muted">Содержимое карточки</p>
          </Panel>
        </div>
      </Example>
      <Example title="Без отступов — под таблицу или список" code="<Panel title flush />">
        <div className="w-full">
          <Panel title="Список" flush>
            <ul className="divide-y divide-rule">
              <li className="px-4 py-2.5 text-ink">Первая строка</li>
              <li className="px-4 py-2.5 text-ink">Вторая строка</li>
            </ul>
          </Panel>
        </div>
      </Example>
    </Examples>
  );
}

function CardItem() {
  return (
    <Examples>
      <Example title="Карточка — сайт и панель" code="card (Panel, Metric, StatCard — тоже card)">
        <div className="card w-full p-4">
          <p className="font-semibold text-ink">Карточка</p>
          <p className="mt-1 caption">Рамка, фон и тень одним классом</p>
        </div>
      </Example>
      <Example title="Строки списка" code="card + list-row">
        <div className="card w-full overflow-hidden">
          {["Первая строка", "Вторая строка", "Третья строка"].map((title) => (
            <div key={title} className="list-row last:border-b-0 text-ink">
              {title}
            </div>
          ))}
        </div>
      </Example>
    </Examples>
  );
}

function TableItem() {
  const [status, setStatus] = useState<MemberStatus>("ACTIVE");
  const [name, setName] = useState("Иван Петров");
  return (
    <div className="grid gap-8">
      <Example title="Таблица" code="<Table head><Row><Cell /></Row></Table>" padded={false}>
        <div className="w-full bg-panel">
          <Table head={["Обращение", "Статус", { label: "Срок", align: "right" }]}>
            <Row>
              <Cell>Иск о взыскании компенсации</Cell>
              <Cell>
                <StatusDot name="На рассмотрении" stage="IN_PROGRESS" />
              </Cell>
              <Cell align="right" muted>
                3 дня
              </Cell>
            </Row>
            <Row>
              <Cell>Жалоба на решение</Cell>
              <Cell>
                <StatusDot name="Решено" stage="DONE" />
              </Cell>
              <Cell align="right" muted>
                —
              </Cell>
            </Row>
          </Table>
        </div>
      </Example>
      <Example title="Таблица состава: поля и меню прямо в строке" code="<StaffTable columns> + InlineInput, StatusMenu, SortHandle — pages/Staff.tsx" padded={false}>
        <div className="w-full bg-panel">
          <StaffTable columns={ACTIVE_COLUMNS}>
            <tr className="staff-row">
              <td className="staff-cell-handle">
                <SortHandle />
              </td>
              <td className="staff-cell">
                <InlineInput value={name} label="Имя" strong onCommit={setName} />
              </td>
              <td className="staff-cell">
                <DiscordLink member={{ discordUserId: "300000000000000001", username: "ivan.petrov" }} />
              </td>
              <td className="staff-cell">
                <InlineInput value="" label="Паспорт" placeholder="Паспорт" onCommit={() => undefined} />
              </td>
              <td className="staff-cell">
                <InlineInput value="Ivan_Petrov" label="Ник на форуме" onCommit={() => undefined} />
              </td>
              <td className="staff-cell text-muted">—</td>
              <td className="staff-cell">
                <StatusMenu value={status} onChange={setStatus} />
              </td>
            </tr>
          </StaffTable>
        </div>
      </Example>
    </div>
  );
}

const SAMPLES: Sample[] = Array.from({ length: 30 }, (_, i) => ({ at: new Date(Date.now() - (30 - i) * 30_000).toISOString(), cpu: 30 + 25 * Math.sin(i / 4) + (i % 3) * 4, mem: 55 + 10 * Math.cos(i / 6) }));

function MetricItem() {
  return (
    <div className="grid gap-8">
      <Example title="Показатель" code="<Metric label value tone />">
        <div className="grid w-full gap-3 sm:grid-cols-3">
          <Metric label="Активные обращения" value={128} />
          <Metric label="Просрочено" value={4} tone="danger" />
          <Metric label="Решено" value={97} tone="success" />
        </div>
      </Example>
      <Examples>
        <Example title="Компактный показатель" code="<StatCard label value hint />">
          <div className="grid w-full gap-3 sm:grid-cols-2">
            <StatCard label="Общий доход" value="125 000 $" />
            <StatCard label="Операций" value={42} hint="за неделю" />
          </div>
        </Example>
        <Example title="Плитка нагрузки" code="<Tile title value note percent /> — pages/SystemLoad.tsx">
          <div className="w-full">
            <Tile title="Процессор" value="64 %" note="4 ядра" percent={64}>
              <Meter percent={64} />
            </Tile>
          </div>
        </Example>
      </Examples>
    </div>
  );
}

function ChartItem() {
  return (
    <Examples>
      <Example title="Шкала" code="<Meter percent />">
        <div className="grid w-full gap-3">
          <Meter percent={35} />
          <Meter percent={78} />
          <Meter percent={95} />
        </div>
      </Example>
      <Example title="График за 15 минут" code="<Trend samples pick label />">
        <div className="w-full">
          <Trend samples={SAMPLES} pick={(s) => s.cpu} label="Процессор" />
        </div>
      </Example>
    </Examples>
  );
}

const TONES = ["tone-neutral", "tone-accent", "tone-ok", "tone-warn", "tone-danger"];

function TagItem() {
  return (
    <div className="grid gap-8">
      <Example title="Метка — сайт и панель: форма badge, цвет tone-* (в панели — <Tag tone />)">
        {TONES.map((tone) => (
          <Variant key={tone} code={`badge ${tone}`}>
            <span className={`badge ${tone}`}>Метка</span>
          </Variant>
        ))}
      </Example>
    </div>
  );
}

function StatusDotItem() {
  return (
    <Example code="<StatusDot name stage />">
      <StatusDot name="На рассмотрении" stage="IN_PROGRESS" />
      <StatusDot name="Решено" stage="DONE" />
      <StatusDot name="Новое" stage="NEW" />
    </Example>
  );
}

function AvatarItem() {
  return (
    <Examples>
      <Example title="Пользователь с профилем в Discord" code="<UserChip user /> — @court/ui/user-chip">
        <UserChip user={{ discordUserId: "300000000000000001", globalName: "Иван Петров", username: "ivan.petrov" }} />
      </Example>
      <Example title="Без профиля" code="<UserChip user={null} fallback />">
        <UserChip user={null} fallback="Система" />
      </Example>
    </Examples>
  );
}

function PersonRowItem() {
  return (
    <Example code="<UserRow user action /> — @court/ui/user-chip">
      <div className="grid w-full max-w-[34rem] gap-2">
        <UserRow user={DEMO_PEOPLE[0]!} />
        <UserRow user={DEMO_PEOPLE[1]!} action={<button type="button" className="btn btn-compact btn-ghost">Права</button>} />
        <div className="empty-slot">Пока пусто</div>
      </div>
    </Example>
  );
}

function FeedItem() {
  return (
    <Example code="<EventCard item canRestore busy onOpen onRestore /> — pages/Audit.tsx">
      <div className="flex w-full flex-col gap-2">
        {DEMO_AUDIT.map((item) => (
          <EventCard key={item.id} item={item} canRestore busy={false} onOpen={() => undefined} onRestore={() => undefined} />
        ))}
      </div>
    </Example>
  );
}

function DetailItem() {
  return (
    <Examples>
      <Example title="Сведения — сайт и панель" code="<Detail label value /> · meta-label + meta-value (досье и ордера сайта)">
        <dl className="grid w-full grid-cols-2 gap-4">
          <Detail label="Автор темы" value="Пётр Иванов" />
          <Detail label="Поступило" value="16.10.2026, 10:15" />
        </dl>
      </Example>
      <Example title="Дела судьи" code="<JudgeCaseList title cases withDates />">
        <JudgeCaseList
          title="Рассмотрено"
          empty="Нет"
          withDates
          cases={[
            { id: "1", title: "Иск о взыскании компенсации", url: "#detail", status: "Решено", statusColor: "329551", decidedAt: new Date().toISOString() },
            { id: "2", title: "Жалоба на решение", url: "#detail", status: "Отклонено", statusColor: "F87171", decidedAt: null },
          ]}
        />
      </Example>
    </Examples>
  );
}

function ToggleListItem() {
  const categories = [
    { id: "c1", name: "Суд" },
    { id: "c2", name: "Архив" },
    { id: "c3", name: "Заседания" },
  ];
  const [enabled, setEnabled] = useState(true);
  const [locked, setLocked] = useState(["c1"]);
  return (
    <Example code="<ChannelLockPanel /> — pages/Settings.tsx">
      <div className="w-full">
        <ChannelLockPanel enabled={enabled} locked={locked} categories={categories} loading={false} onToggle={setEnabled} onChange={(ids) => setLocked(ids)} />
      </div>
    </Example>
  );
}

function CalendarItem() {
  const now = new Date();
  const [cursor, setCursor] = useState(now);
  const start = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate());
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return (
    <Examples>
      <Example title="Мини-календарь" code="<MiniMonth cursor range now visible onPick /> — pages/calendar/Sidebar.tsx">
        <div className="w-64">
          <MiniMonth cursor={cursor} range={{ start, end }} highlightRange now={now} visible={() => true} onPick={setCursor} />
        </div>
      </Example>
      <Example title="Карточка заседания" code="<HearingCard item onClose /> — pages/calendar/Popovers.tsx">
        <div className="popover static max-h-none w-full max-w-sm">
          <HearingCard item={DEMO_HEARINGS[0]!} onClose={() => undefined} />
        </div>
      </Example>
    </Examples>
  );
}

function PersonLineItem() {
  const people = [
    { name: "Иван Петров", role: "Председательствующий" },
    { name: "Анна Смирнова", role: "Судья коллегии" },
  ];
  return (
    <Examples>
      <Example title="Строки" code="person-line + person-line-name, person-line-role">
        <div className="card w-full p-5">
          {people.map((p) => (
            <div key={p.name} className="person-line">
              <span className="person-line-name doc-text">{p.name}</span>
              <span className="person-line-role">{p.role}</span>
            </div>
          ))}
        </div>
      </Example>
      <Example title="С кнопками справа" code="person-line-actions — «Состав» в CaseDetail панели">
        <div className="card w-full p-5">
          {people.map((p) => (
            <div key={p.name} className="person-line-actions">
              <span className="min-w-0">
                <span className="person-line-name doc-text block">{p.name}</span>
                <span className="person-line-role block">{p.role}</span>
              </span>
              <span className="flex flex-none items-center gap-2">
                <button type="button" className="btn btn-secondary btn-compact">
                  Заменить
                </button>
                <button type="button" className="btn-icon-box btn-remove" aria-label={`Убрать ${p.name}`}>
                  ✕
                </button>
              </span>
            </div>
          ))}
        </div>
      </Example>
    </Examples>
  );
}

function StyleCardItem() {
  const [picked, setPicked] = useState("a");
  return (
    <Example code="style-card · выбранная — style-card-active">
      <div className="grid w-full grid-cols-2 gap-4 sm:grid-cols-3">
        {[
          { id: "a", name: "Верховный суд" },
          { id: "b", name: "Окружной суд" },
        ].map((s) => (
          <button key={s.id} type="button" className={`style-card ${picked === s.id ? "style-card-active" : ""}`} aria-pressed={picked === s.id} onClick={() => setPicked(s.id)}>
            <div className="style-thumb bg-paper">
              <div className="style-thumb-seal" />
              <div className="style-thumb-line mx-auto mt-5 h-1.5 w-3/4" />
              <div className="style-thumb-line mx-auto mt-3 w-1/2" />
            </div>
            <div className="px-5 pb-5 font-extrabold">{s.name}</div>
          </button>
        ))}
      </div>
    </Example>
  );
}

function LoginItem() {
  return (
    <Example code="login-page > login-card + login-kicker, login-title, login-text, btn btn-primary btn-discord">
      <div className="login-card">
        <div className="login-title mt-2">Необходимо войти в аккаунт</div>
        <button type="button" className="btn btn-primary btn-discord mt-6 w-full">
          <DiscordIcon />
          Войти через Discord
        </button>
      </div>
    </Example>
  );
}

export const DATA: KitItem[] = [
  { id: "panel", name: "Panel", Component: PanelItem },
  { id: "card", name: "Card", Component: CardItem },
  { id: "table", name: "Table", Component: TableItem },
  { id: "metric", name: "Metric", Component: MetricItem },
  { id: "chart", name: "Chart", Component: ChartItem },
  { id: "tag", name: "Tag", Component: TagItem },
  { id: "status-dot", name: "StatusDot", Component: StatusDotItem },
  { id: "avatar", name: "UserChip", Component: AvatarItem },
  { id: "person-row", name: "UserRow", Component: PersonRowItem },
  { id: "feed", name: "Feed", Component: FeedItem },
  { id: "detail", name: "Detail", Component: DetailItem },
  { id: "person-line", name: "PersonLine", Component: PersonLineItem },
  { id: "style-card", name: "StyleCard", Component: StyleCardItem },
  { id: "login", name: "Login", Component: LoginItem },
  { id: "toggle-list", name: "ToggleList", Component: ToggleListItem },
  { id: "calendar", name: "Calendar", Component: CalendarItem },
];
