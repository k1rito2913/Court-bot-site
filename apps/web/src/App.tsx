import { ThemeToggle } from "./components/ThemeToggle";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import { ApiError, api, useApprovals, useMe } from "./api/hooks";
import { calendarLink, isCalendarHost, isFormsHost } from "./api/client";
import { useAppSettings } from "./components/Watermark";
import { EnvironmentSwitcher } from "./components/EnvironmentSwitcher";
import type { Me } from "./api/types";
import { Button, ErrorState, LoadingState, Tag } from "./components/ui";
import Cases from "./pages/Cases";
import CaseDetail from "./pages/CaseDetail";
import Docflow from "./pages/Docflow";
import { TemplateEditorPage, TemplatesGallery } from "./pages/DocflowTemplates";
import { TemplateDesignerPage } from "./pages/designer/TemplateDesigner";
import Developer from "./pages/Developer";
import UiKit from "./pages/uikit/UiKit";
import NotFound from "./pages/NotFound";
import Login from "./pages/Login";
import Audit from "./pages/Audit";
import Automation from "./pages/Automation";
import Forms from "./pages/Forms";
import FormDetail from "./pages/forms/FormDetail";
import PublicForm from "./pages/PublicForm";
import Info from "./pages/Info";
import Staff from "./pages/Staff";
import Settings from "./pages/Settings";
import Stats from "./pages/Stats";
import PublicReport from "./pages/PublicReport";
import Notifications from "./pages/Notifications";
import PublicCalendar from "./pages/PublicCalendar";
import Economy from "./pages/Economy";
import BonusSheetPage from "./pages/BonusSheet";
import { SharedPrefsSync, Watermark67 } from "./components/Watermark";

// Пустой список прав — пункт видят все, у кого есть панель.
type Scope = string | string[];

type NavChild = { to: string; label: string; scope: Scope };

type NavItem = {
  to: string;
  label: string;
  icon: keyof typeof NAV_ICONS;
  end?: boolean;
  scope: Scope;
  devOnly?: boolean;
  children?: NavChild[];
};

type NavSection = { label: string | null; items: NavItem[] };

const NAV_ICONS = {
  info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01",
  doc: "M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 13h6M9 17h6",
  coins: "M12 2v20M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6",
  users: "M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 20v-1a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  inbox: "M3 13h5l2 3h4l2-3h5M5 5h14l2 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  automation: "",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  history: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2",
  forms: "M9 4H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2M9 2h6v4H9zM9 12h6M9 16h4",
  bell: "M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0",
};

// Навигация.
const NAV: NavSection[] = [
  {
    label: "Работа",
    items: [
      { to: "", label: "Информация", icon: "info", end: true, scope: [] },
      {
        to: "docflow",
        label: "Документооборот",
        icon: "doc",
        end: true,
        scope: "docflow.manage",
        children: [{ to: "templates", label: "Шаблоны", scope: "docflow.manage" }],
      },
    ],
  },
  {
    label: "Экономика",
    items: [
      {
        to: "economy",
        label: "Экономика",
        icon: "coins",
        scope: "economy.view",
        children: [{ to: "economy?tab=settings", label: "Настройки экономики", scope: "economy.manage" }],
      },
    ],
  },
  {
    label: "Рабочее пространство",
    items: [
      { to: "staff", label: "Состав", icon: "users", scope: "staff.view" },
      { to: "cases", label: "Обращения", icon: "inbox", scope: "cases.view" },
      { to: "stats", label: "Отчётность", icon: "chart", scope: "cases.view" },
      { to: "automation", label: "Автоматизация", icon: "automation", scope: ["parser.manage", "settings.manage"] },
      { to: "settings", label: "Настройки", icon: "gear", scope: ["settings.manage", "statuses.manage"] },
    ],
  },
  {
    label: null,
    items: [
      {
        to: "audit",
        label: "Аудит",
        icon: "history",
        scope: "audit.view",
        children: [{ to: "audit?view=objects", label: "Объекты Discord", scope: "audit.restore" }],
      },
      { to: "forms", label: "Формы", icon: "forms", scope: "settings.manage" },
      { to: "notifications", label: "Уведомления", icon: "bell", scope: [], devOnly: true },
    ],
  },
];

function visibleNav(scopes: string[], isDeveloper: boolean): { label: string | null; items: (NavItem & { allowed: boolean })[] }[] {
  const permitted = (scope: Scope) => {
    const list = Array.isArray(scope) ? scope : [scope];
    return isDeveloper || list.length === 0 || list.some((one) => scopes.includes(one));
  };
  return NAV.map((section) => ({
    label: section.label,
    items: section.items.flatMap((item) => {
      if (item.devOnly && !isDeveloper) return [];
      const children = item.children?.filter((child) => permitted(child.scope));
      const allowed = permitted(item.scope);
      if (!allowed && !children?.length) return [];
      return [{ ...item, children, allowed }];
    }),
  })).filter((section) => section.items.length > 0);
}

// Совпадает ли адрес пункта меню с текущим, с учётом параметров вроде ?tab=settings.
function matches(to: string, end: boolean | undefined, pathname: string, search: string): boolean {
  const [path, query] = to.split("?");
  const target = `/${path}`;
  const pathOk = end || !path ? pathname === target || pathname === `${target}/` : pathname === target || pathname.startsWith(`${target}/`);
  if (!pathOk) return false;
  if (!query) return true;
  const want = new URLSearchParams(query);
  const have = new URLSearchParams(search);
  return [...want.entries()].every(([key, value]) => have.get(key) === value);
}

// Значок «Автоматизации» залитый и в сетке 256, поэтому рисуется отдельно.
const AUTOMATION_ICON =
  "M144.282 145.51A32 32 0 0 1 150 145c4.032 0 7.89.746 11.444 2.107L175.584 127l.54.306A31.88 31.88 0 0 1 168 106c0-17.673 14.327-32 32-32s32 14.327 32 32s-14.327 32-32 32c-3.672 0-7.2-.619-10.485-1.757l-14.31 21.038A31.86 31.86 0 0 1 182 177c0 17.673-14.327 32-32 32s-32-14.327-32-32c0-9.767 4.376-18.512 11.274-24.382l-20.764-41.28A32 32 0 0 1 102 112a32 32 0 0 1-8.16-1.05l-14.716 25.93C85.21 142.705 89 150.91 89 160c0 17.673-14.327 32-32 32s-32-14.327-32-32s14.327-32 32-32c2.655 0 5.234.323 7.7.932l14.809-26.17C73.638 96.963 70 88.907 70 80c0-17.673 14.327-32 32-32s32 14.327 32 32c0 9.563-4.195 18.146-10.844 24.01zM200 122c8.837 0 16-7.163 16-16s-7.163-16-16-16s-16 7.163-16 16s7.163 16 16 16M57 176c8.837 0 16-7.163 16-16s-7.163-16-16-16s-16 7.163-16 16s7.163 16 16 16m45-80c8.837 0 16-7.163 16-16s-7.163-16-16-16s-16 7.163-16 16s7.163 16 16 16m48 97c8.837 0 16-7.163 16-16s-7.163-16-16-16s-16 7.163-16 16s7.163 16 16 16";

function NavIcon({ name }: { name: keyof typeof NAV_ICONS }) {
  if (name === "automation") {
    return (
      <svg className="shrink-0" width="16" height="16" viewBox="0 0 256 256" aria-hidden>
        <path fill="currentColor" fillRule="evenodd" d={AUTOMATION_ICON} />
      </svg>
    );
  }
  return (
    <svg className="shrink-0" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={NAV_ICONS[name]} />
    </svg>
  );
}

// Вход через Discord.
function useOAuthCallback(): { pending: boolean; error: string | null } {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [pending, setPending] = useState(() => new URLSearchParams(location.search).has("code"));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const state = params.get("state");
    if (!code || !state) return;

    const path = window.location.pathname;
    const landing = path.startsWith("/auth/callback") || path.startsWith("/api/auth/") ? "/" : path;
    navigate(landing, { replace: true });

    api
      .post<{ ok: boolean; returnTo?: string | null }>("/api/auth/discord", { code, state })
      .then((result) => {
        // Вход начат на странице формы — возвращаемся на неё. Адрес проверил сервер.
        if (result.returnTo) {
          window.location.replace(result.returnTo);
          return new Promise<never>(() => undefined);
        }
        return queryClient.invalidateQueries({ queryKey: ["me"] });
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Вход не удался"))
      .finally(() => setPending(false));
  }, [queryClient, navigate]);

  return { pending, error };
}

export default function App() {
  return (
    <>
      <SharedPrefsSync />
      <Watermark67 />
      <AppContent />
    </>
  );
}

function AppContent() {
  const isPublicPage =
    isCalendarHost() ||
    isFormsHost() ||
    window.location.pathname.startsWith("/report/") ||
    window.location.pathname.startsWith("/calendar") ||
    window.location.pathname.startsWith("/bonus/") ||
    window.location.pathname.startsWith("/f/");

  const oauth = useOAuthCallback();
  const me = useMe(!isPublicPage);

  if (isCalendarHost()) {
    return (
      <Routes>
        <Route path="*" element={<PublicCalendar />} />
      </Routes>
    );
  }

  // На адресе форм есть только формы: forms.example.com/<адрес формы>.
  if (isFormsHost()) {
    return (
      <Routes>
        <Route path="/:slug" element={<PublicForm />} />
        <Route path="/f/:slug" element={<PublicForm />} />
        <Route path="*" element={<PublicForm />} />
      </Routes>
    );
  }

  if (isPublicPage) {
    return (
      <Routes>
        <Route path="/report/:slug" element={<PublicReport />} />
        <Route path="/calendar" element={<CalendarPage />} />
        <Route path="/bonus/:id" element={<BonusSheetPage />} />
        <Route path="/f/:slug" element={<PublicForm />} />
      </Routes>
    );
  }

  if (oauth.pending || me.isLoading) {
    return (
      <div className="mx-auto max-w-2xl p-10">
        <LoadingState label={oauth.pending ? "Завершаем вход" : "Проверяем сессию"} />
      </div>
    );
  }

  if (me.isError) {
    if (me.error instanceof ApiError && me.error.status === 401) return <Login />;

    return (
      <div className="mx-auto max-w-xl p-10">
        <ErrorState error={me.error} onRetry={() => void me.refetch()} />
      </div>
    );
  }

  const servers = me.data?.servers ?? [];

  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/dev" element={<Developer />} />
      <Route path="/uikit/:item?" element={<UiKit />} />
      <Route path="/auth/callback" element={<Navigate to="/" replace />} />
      <Route path="/s/:serverId/*" element={<LegacyServerPath />} />
      <Route path="/*" element={servers.length > 0 ? <ServerLayout /> : <NoPanelAccess access={me.data?.access} />} />
    </Routes>
  );
}

// Выбранный сервер.
const SERVER_KEY = "panel:server";

function readServerChoice(): string | null {
  try {
    return window.localStorage.getItem(SERVER_KEY);
  } catch {
    return null;
  }
}

function writeServerChoice(serverId: string) {
  try {
    window.localStorage.setItem(SERVER_KEY, serverId);
  } catch {
    // Не критично.
  }
}

function LegacyServerPath() {
  const { serverId, "*": rest } = useParams<{ serverId: string; "*": string }>();
  const location = useLocation();
  if (serverId) writeServerChoice(serverId);
  return <Navigate to={`/${rest ?? ""}${location.search}`} replace state={location.state} />;
}

function ServerLayout() {
  const me = useMe();
  const [choice, setChoice] = useState(readServerChoice);
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);
  const [navHidden, setNavHidden] = useState(() => {
    try {
      return window.localStorage.getItem(NAV_HIDDEN_KEY) === "1";
    } catch {
      return false;
    }
  });
  const toggleNav = () =>
    setNavHidden((hidden) => {
      try {
        window.localStorage.setItem(NAV_HIDDEN_KEY, hidden ? "0" : "1");
      } catch {
        // Не критично.
      }
      return !hidden;
    });

  const servers = me.data?.servers ?? [];
  const current = servers.find((s) => s.id === choice) ?? servers[0];
  const isDeveloper = Boolean(me.data?.user.isDeveloper);
  const seesCases = Boolean(current) && (isDeveloper || Boolean(current?.scopes.includes("cases.view")));
  const approvals = useApprovals(current?.id ?? "", seesCases);
  const pendingApprovals = approvals.data?.length ?? 0;

  if (!current) return <NoPanelAccess access={me.data?.access} />;
  const serverId = current.id;

  const environmentLabel = servers.length > 1 ? current.label : "Веб-панель";

  const logout = async (): Promise<void> => {
    try {
      await api.post("/api/auth/logout");
    } finally {
      queryClient.clear();
      navigate("/login", { replace: true });
    }
  };

  const fullBleed = /\/docflow\/?$/.test(location.pathname);
  const docflowRest = location.pathname.match(/\/docflow\/([^/]+)\/?$/)?.[1];
  const actPage = docflowRest !== undefined && docflowRest !== "templates";
  // Редактор шаблона листа занимает весь экран: меню сайта на нём не показывается.
  const designerPage = /^\/templates\/[^/]+\/?$/.test(location.pathname);

  const navClass = (active: boolean) => `nav-item flex items-center gap-2.5 ${active ? "nav-item-active" : ""}`;
  const childActive = (child: NavChild) => matches(child.to, false, location.pathname, location.search);
  const itemActive = (item: NavItem) =>
    (item.to === "docflow" && actPage) ||
    (matches(item.to, item.end, location.pathname, location.search) && !(item.children ?? []).some(childActive));

  return (
    <div className="min-h-screen md:flex">
      <header className={`sticky top-0 z-30 items-center justify-between gap-3 border-b border-rule bg-panel px-4 py-2.5 md:hidden ${designerPage ? "hidden" : "flex"}`}>
        <button
          type="button"
          onClick={() => setMenuOpen((open) => !open)}
          aria-expanded={menuOpen}
          aria-controls="main-nav"
          className="rounded-md border border-rule-strong px-3 py-1.5 font-medium"
        >
          Разделы
        </button>
        <span className="truncate text-muted">{environmentLabel}</span>
      </header>

      <aside
        id="main-nav"
        data-hidden={navHidden}
        className={designerPage ? "hidden" : `${menuOpen ? "block" : "hidden"} nav-shell shrink-0 bg-panel md:sticky md:top-0 md:z-40 md:block md:h-screen`}
      >
        {/* Кнопка привязана к правому краю панели: при сворачивании едет вместе с ним влево
            и останавливается в углу (см. .nav-toggle в styles.css). */}
        <button
          type="button"
          className={`nav-toggle btn-icon z-10 hidden size-7.5 rounded-md border md:inline-grid ${
            navHidden ? "border-rule bg-panel" : "border-transparent"
          }`}
          onClick={toggleNav}
          title={navHidden ? "Показать меню" : "Скрыть меню"}
          aria-label={navHidden ? "Показать меню" : "Скрыть меню"}
          aria-controls="main-nav"
        >
          <PanelIcon />
        </button>
        <div className="nav-inner flex h-full flex-col border-rule p-3 md:border-r">
          <div className="px-2 py-2">
            <span className="flex h-7.5 items-center justify-between gap-2">
              <span className="min-w-0 font-semibold tracking-[-0.011em] text-ink" title="Веб-панель управления">Веб-панель управления</span>
              <span aria-hidden className="hidden size-7.5 shrink-0 md:block" />
            </span>
            {servers.length > 1 ? (
              <EnvironmentSwitcher
                environments={servers}
                value={serverId}
                onChange={(id) => {
                  setMenuOpen(false);
                  setChoice(id);
                  writeServerChoice(id);
                  navigate("/");
                }}
              />
            ) : null}
          </div>

          <nav className="mt-4 flex flex-col">
            {visibleNav(current.scopes, isDeveloper).map((section) => (
              <div
                key={section.label ?? "plain"}
                className={`flex flex-col gap-0.5 [&+&]:mt-3 ${section.label ? "" : "border-t border-rule pt-3"}`}
              >
                {section.label && <div className="px-3 pb-1 text-[0.75rem] font-medium text-faint">{section.label}</div>}
                {section.items.map((item) => (
                  <div key={item.to} className="flex flex-col gap-0.5">
                    {item.allowed ? (
                      <Link to={`/${item.to}`} onClick={() => setMenuOpen(false)} className={navClass(itemActive(item))} aria-current={itemActive(item) ? "page" : undefined}>
                        <NavIcon name={item.icon} />
                        <span className="min-w-0 truncate">{item.label}</span>
                        {item.to === "cases" && pendingApprovals > 0 && (
                          <span className="ml-auto" title="Решения ждут подтверждения">
                            <Tag tone="danger">{pendingApprovals}</Tag>
                          </span>
                        )}
                      </Link>
                    ) : (
                      <span className="nav-heading">{item.label}</span>
                    )}
                    {item.children && item.children.length > 0 && (
                      <div className="nav-group">
                        {item.children.map((child) => (
                          <Link key={child.to} to={`/${child.to}`} onClick={() => setMenuOpen(false)} className={navClass(childActive(child))} aria-current={childActive(child) ? "page" : undefined}>
                            {child.label}
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </nav>

          {me.data?.user.isDeveloper && (
            <nav className="mt-6 border-t border-rule pt-4">
              <NavLink
                to="/dev"
                state={{ from: location.pathname + location.search }}
                onClick={() => setMenuOpen(false)}
                className="nav-item nav-item-sm block"
              >
                Среда разработчика
              </NavLink>
              <NavLink
                to="/uikit"
                state={{ from: location.pathname + location.search }}
                onClick={() => setMenuOpen(false)}
                className="nav-item nav-item-sm block"
              >
                UI-кит
              </NavLink>
            </nav>
          )}

          <div className="mt-auto border-t border-rule px-3 pt-3">
            <div className="mb-3">
              <ThemeToggle />
            </div>
            <span className="block truncate text-[0.8125rem] text-ink">
              {me.data?.user.username}
            </span>
            <button
              type="button"
              className="link-muted mt-0.5 text-[0.8125rem]"
              onClick={() => void logout()}
            >
              Выйти
            </button>
          </div>
        </div>
      </aside>

      <main key={location.pathname} className="min-w-0 flex-1">
        <div
          className={
            designerPage
              ? "h-dvh"
              : fullBleed
              ? "h-[calc(100dvh_-_3.1rem)] min-[768px]:h-dvh"
              : actPage
                ? `${NAV_EASE} ${navHidden ? "md:pt-14" : ""}`
                : `mx-auto w-full max-w-[1800px] p-4 md:py-7 md:pr-8 ${NAV_EASE} ${navHidden ? "md:pl-16" : "md:pl-8"}`
          }
        >
          <Routes>
            <Route index element={<Info serverId={serverId} />} />
            <Route path="cases" element={<Cases serverId={serverId} />} />
            <Route path="cases/:caseId" element={<CaseDetail serverId={serverId} />} />
            <Route path="docflow" element={<Docflow serverId={serverId} />} />
            <Route path="templates" element={<TemplatesGallery serverId={serverId} />} />
            <Route path="templates/:designId" element={<TemplateDesignerPage serverId={serverId} />} />
            <Route path="docflow/templates" element={<Navigate to="/templates" replace />} />
            <Route path="docflow/:templateId" element={<TemplateEditorPage serverId={serverId} />} />
            <Route path="staff" element={<Staff serverId={serverId} />} />
            <Route path="statuses" element={<Navigate to="/settings" replace />} />
            <Route path="economy" element={<Economy serverId={serverId} />} />
            <Route path="stats" element={<Stats serverId={serverId} />} />
            <Route path="automation" element={<Automation serverId={serverId} />} />
            <Route path="parser" element={<Navigate to="/automation" replace />} />
            <Route path="audit" element={<Audit serverId={serverId} />} />
            <Route path="logs" element={<Navigate to="../audit" replace />} />
            <Route path="settings" element={<Settings serverId={serverId} />} />
            <Route path="forms" element={<Forms serverId={serverId} />} />
            <Route path="forms/:formId" element={<FormDetail serverId={serverId} />} />
            <Route
              path="notifications"
              element={isDeveloper ? <Notifications serverId={serverId} /> : <NotFound inLayout />}
            />
            <Route path="recovery" element={<RecoveryRedirect />} />
            <Route path="*" element={<NotFound inLayout />} />
          </Routes>
        </div>
      </main>
    </div>
  );
}

const NAV_HIDDEN_KEY = "panel:nav-hidden";
// Та же кривая и длительность, что у .nav-shell в styles.css.
const NAV_EASE = "md:transition-[padding] md:duration-300 md:ease-[cubic-bezier(0.32,0.72,0,1)]";

function RecoveryRedirect() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  params.set("view", "objects");
  return <Navigate to={`../audit?${params.toString()}`} replace />;
}

function PanelIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </svg>
  );
}

const REDIRECT_OLD_CALENDAR_LINK = true;

function CalendarPage() {
  const settings = useAppSettings();
  const target = REDIRECT_OLD_CALENDAR_LINK ? (settings.data?.calendarUrl ?? null) : null;
  const elsewhere = target !== null && originOf(target) !== window.location.origin;

  useEffect(() => {
    if (elsewhere && target) window.location.replace(target);
  }, [elsewhere, target]);

  if ((REDIRECT_OLD_CALENDAR_LINK && settings.isLoading) || elsewhere) return null;
  return <PublicCalendar />;
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

// Нет доступа к панели.
function NoPanelAccess({ access }: { access?: Me["access"] }) {
  const settings = useAppSettings();
  const siteUrl = access?.site ? access.siteUrl : null;
  if (siteUrl) {
    return (
      <div className="mx-auto max-w-xl p-10">
        <h1 className="text-[1.3rem] font-semibold tracking-[-0.011em]">Ошибка доступа</h1>
        <p className="mt-2 text-muted">У вас отсуствует доступ. Если вы считаете что у вас должен быть доступ напишите лидеру, зам. лидеру.</p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => window.location.assign(siteUrl)}>
            На главную
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-xl p-10">
      <h1 className="text-[1.3rem] font-semibold tracking-[-0.011em]">У вас нет доступа</h1>
      <p className="mt-2 text-muted">
        Веб-панель и сайт суда вам сейчас недоступны. Если доступ должен быть, обратитесь к лидеру или
        заместителю лидера.
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => window.location.assign(calendarLink(settings.data?.calendarUrl, access?.siteUrl))}>
          Перейти в судебный календарь
        </Button>
      </div>
    </div>
  );
}
