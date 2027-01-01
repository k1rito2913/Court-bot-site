import { PageHeader, Panel } from "../../components/ui";
import { CalendarMark, IconCheck, IconClock, IconClose, IconCourt, IconDown, IconExternal, IconJudge, IconLeft, IconLock, IconMenu, IconPeople, IconPlace, IconRight, IconViews } from "../calendar/icons";
import { Example, Examples } from "./kit";
import type { KitItem } from "./types";

const PALETTE: { group: string; tokens: string[] }[] = [
  { group: "Фоны", tokens: ["canvas", "panel", "inset", "elevated", "hover"] },
  { group: "Линии", tokens: ["rule", "rule-strong"] },
  { group: "Текст", tokens: ["ink", "muted", "faint"] },
  { group: "Акцент и главная кнопка", tokens: ["accent", "accent-soft", "btn", "btn-hover", "btn-ink"] },
  { group: "Состояния", tokens: ["ok", "ok-soft", "warn", "warn-soft", "danger", "danger-soft", "info"] },
  { group: "Прочее", tokens: ["gold", "gold-soft", "gold-ink", "overlay", "paper", "board"] },
];

function Colors() {
  return (
    <div className="grid gap-8">
      {PALETTE.map(({ group, tokens }) => (
        <section key={group}>
          <h3 className="mb-3 text-[0.8125rem] font-medium text-muted">{group}</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
            {tokens.map((token) => (
              <div key={token} className="min-w-0">
                <div className="h-14 rounded-lg border border-rule" style={{ background: `var(--color-${token})` }} />
                <code className="mt-1.5 block truncate font-mono text-[0.75rem] text-ink">{token}</code>
                <code className="block truncate font-mono text-[0.7rem] text-faint">--color-{token}</code>
              </div>
            ))}
          </div>
        </section>
      ))}
      <section>
        <h3 className="mb-3 text-[0.8125rem] font-medium text-muted">Тень</h3>
        <div className="card grid h-20 w-48 place-items-center caption">shadow-panel</div>
      </section>
    </div>
  );
}

const TEXT_STYLES: { label: string; className: string; sample: string }[] = [
  { label: "Заголовок раздела в карточке", className: "heading-section", sample: "Заместители" },
  { label: "Заголовок группы", className: "heading-group", sample: "Суды" },
  { label: "Основной текст", className: "text-ink", sample: "Обращение передано судье" },
  { label: "Второстепенный текст", className: "text-muted", sample: "Последняя активность вчера" },
  { label: "Подпись и пояснение", className: "caption", sample: "Нужен, чтобы связать ответы на форуме с пользователем" },
  { label: "Бледный текст", className: "caption-faint", sample: "ID: 300000000000000001" },
  { label: "Моноширинный", className: "font-mono text-[0.8125rem] text-ink", sample: "5865F2" },
  { label: "Шрифт сайта", className: "font-site text-ink", sample: "Определение о принятии искового заявления" },
];

function Typography() {
  return (
    <div className="grid gap-8">
      <Example title="Заголовок страницы" code="<PageHeader title description actions />">
        <div className="w-full">
          <PageHeader title="Обращения" description="Описание страницы под заголовком" />
        </div>
      </Example>
      <Example title="Заголовок карточки" code="<Panel title description />">
        <div className="w-full">
          <Panel title="Доступ к панели" description="Пояснение под заголовком карточки">
            <p className="text-muted">Содержимое карточки</p>
          </Panel>
        </div>
      </Example>
      <Example title="Стили текста">
        <dl className="grid w-full gap-4">
          {TEXT_STYLES.map((style) => (
            <div key={style.label} className="grid gap-1 sm:grid-cols-[14rem_1fr] sm:items-baseline">
              <dt className="caption-faint">{style.label}</dt>
              <dd className="m-0 min-w-0">
                <span className={style.className}>{style.sample}</span>
                <code className="mt-0.5 block font-mono text-[0.7rem] text-faint">{style.className}</code>
              </dd>
            </div>
          ))}
        </dl>
      </Example>
    </div>
  );
}

const ICONS = [
  ["IconMenu", <IconMenu key="menu" />],
  ["IconLeft", <IconLeft key="left" />],
  ["IconRight", <IconRight key="right" />],
  ["IconDown", <IconDown key="down" />],
  ["IconViews", <IconViews key="views" />],
  ["IconClose", <IconClose key="close" />],
  ["IconExternal", <IconExternal key="external" />],
  ["IconClock", <IconClock key="clock" />],
  ["IconCourt", <IconCourt key="court" />],
  ["IconJudge", <IconJudge key="judge" />],
  ["IconPlace", <IconPlace key="place" />],
  ["IconPeople", <IconPeople key="people" />],
  ["IconLock", <IconLock key="lock" open={false} />],
  ["IconCheck", <IconCheck key="check" />],
] as const;

function Icons() {
  return (
    <Examples>
      <Example title="Значки" code="pages/calendar/icons.tsx">
        <div className="grid w-full grid-cols-3 gap-3 sm:grid-cols-5">
          {ICONS.map(([name, icon]) => (
            <div key={name} className="grid justify-items-center gap-1.5 rounded-lg border border-rule bg-panel px-2 py-3 text-ink">
              {icon}
              <code className="font-mono text-[0.68rem] text-faint">{name}</code>
            </div>
          ))}
        </div>
      </Example>
      <Example title="Знак календаря с числом" code="<CalendarMark day={16} />">
        <CalendarMark day={new Date().getDate()} />
      </Example>
    </Examples>
  );
}

export const FOUNDATIONS: KitItem[] = [
  { id: "colors", name: "Colors", Component: Colors },
  { id: "typography", name: "Typography", Component: Typography },
  { id: "icons", name: "Icons", Component: Icons },
];
