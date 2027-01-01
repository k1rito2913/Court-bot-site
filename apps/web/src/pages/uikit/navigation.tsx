import { useState } from "react";
import { EnvironmentSwitcher } from "../../components/EnvironmentSwitcher";
import { ThemeToggle } from "../../components/ThemeToggle";
import { Button, SegmentedControl } from "../../components/ui";
import { Crumbs } from "../DocflowTemplates";
import { DiscordLink } from "../Staff";
import { Example, Examples } from "./kit";
import type { KitItem } from "./types";

function Sidebar() {
  const [active, setActive] = useState("Обращения");
  const item = (label: string) => (
    <button key={label} type="button" className={`nav-item text-left ${active === label ? "nav-item-active" : ""}`} onClick={() => setActive(label)}>
      {label}
    </button>
  );
  return (
    <Examples>
      <Example title="Пункты меню и подразделы" code="nav-item · nav-item-active · nav-group · nav-heading">
        <nav className="flex w-60 flex-col gap-0.5 rounded-lg border border-rule bg-panel p-3">
          {item("Главная")}
          {item("Обращения")}
          {item("Документооборот")}
          <div className="nav-group">
            {item("Шаблоны")}
            {item("Состав")}
          </div>
          <span className="nav-heading">Экономика</span>
        </nav>
      </Example>
      <Example title="Мелкие пункты под меню" code="nav-item nav-item-sm block">
        <nav className="w-60 rounded-lg border border-rule bg-panel p-3">
          <button type="button" className="nav-item nav-item-sm block w-full text-left">
            Среда разработчика
          </button>
          <button type="button" className="nav-item nav-item-sm block w-full text-left">
            UI-кит
          </button>
        </nav>
      </Example>
    </Examples>
  );
}

function Breadcrumb() {
  return (
    <Example code='<Crumbs current="…" /> — pages/DocflowTemplates.tsx'>
      <Crumbs current="Определение о принятии искового заявления" />
    </Example>
  );
}

function Tabs() {
  const [period, setPeriod] = useState<"week" | "month">("week");
  const [tab, setTab] = useState<"health" | "load" | "audit">("health");
  return (
    <Examples>
      <Example title="Два режима" code="<SegmentedControl value options onChange />">
        <SegmentedControl
          value={period}
          options={[
            { value: "week", label: "Неделя" },
            { value: "month", label: "Месяц" },
          ]}
          onChange={setPeriod}
        />
      </Example>
      <Example title="Вкладки страницы">
        <SegmentedControl
          value={tab}
          options={[
            { value: "health", label: "Состояние" },
            { value: "load", label: "Нагрузка" },
            { value: "audit", label: "Аудит" },
          ]}
          onChange={setTab}
        />
      </Example>
    </Examples>
  );
}

function Environment() {
  const environments = [
    { id: "e1", label: "Окружение 1" },
    { id: "e2", label: "Тестовый сервер" },
  ];
  const [value, setValue] = useState("e1");
  return (
    <Example code="<EnvironmentSwitcher environments value onChange />">
      <div className="w-60 rounded-lg border border-rule bg-panel p-3">
        <EnvironmentSwitcher environments={environments} value={value} onChange={setValue} />
      </div>
    </Example>
  );
}

function Theme() {
  return (
    <Example code="<ThemeToggle />">
      <ThemeToggle />
    </Example>
  );
}

function Pagination() {
  const [page, setPage] = useState(2);
  const pages = 5;
  return (
    <Example code="pager + pager-info, кнопки btn btn-secondary — на сайте и в панели" padded={false}>
      <div className="pager w-full pb-4">
        <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>
          Назад
        </Button>
        <span className="pager-info">
          Страница {page} из {pages}
        </span>
        <Button disabled={page >= pages} onClick={() => setPage(page + 1)}>
          Дальше
        </Button>
      </div>
    </Example>
  );
}

function Links() {
  return (
    <Examples columns={3}>
      <Example title="Приглушённая" code="link-muted hover:underline">
        <button type="button" className="link-muted text-[0.8125rem] hover:underline">
          Подробнее
        </button>
      </Example>
      <Example title="В тексте и таблице" code="text-ink underline-offset-2 hover:underline">
        <a href="#links" className="text-ink underline-offset-2 hover:underline">
          Иск о взыскании компенсации
        </a>
      </Example>
      <Example title="Профиль Discord" code="<DiscordLink member />">
        <DiscordLink member={{ discordUserId: "300000000000000001", username: "ivan.petrov" }} />
      </Example>
    </Examples>
  );
}

export const NAVIGATION: KitItem[] = [
  { id: "sidebar", name: "Sidebar", Component: Sidebar },
  { id: "breadcrumb", name: "Breadcrumb", Component: Breadcrumb },
  { id: "tabs", name: "Tabs", Component: Tabs },
  { id: "environment-switcher", name: "EnvironmentSwitcher", Component: Environment },
  { id: "theme-toggle", name: "ThemeToggle", Component: Theme },
  { id: "pagination", name: "Pagination", Component: Pagination },
  { id: "link", name: "Link", Component: Links },
];
