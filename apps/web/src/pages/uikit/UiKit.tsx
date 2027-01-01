import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useMe } from "../../api/hooks";
import { ThemeToggle } from "../../components/ThemeToggle";
import { LoadingState } from "../../components/ui";
import NotFound from "../NotFound";
import { BUTTONS } from "./buttons";
import { DATA } from "./data";
import "./demo";
import { FEEDBACK } from "./feedback";
import { FOUNDATIONS } from "./foundations";
import { INPUTS } from "./inputs";
import { NAVIGATION } from "./navigation";
import { OVERLAYS } from "./overlays";
import type { KitGroup, KitItem } from "./types";

export const KIT: KitGroup[] = [
  { title: "Основы", items: FOUNDATIONS },
  { title: "Навигация", items: NAVIGATION },
  { title: "Кнопки", items: BUTTONS },
  { title: "Поля", items: INPUTS },
  { title: "Данные", items: DATA },
  { title: "Обратная связь", items: FEEDBACK },
  { title: "Окна", items: OVERLAYS },
];

const ALL = KIT.flatMap((group) => group.items);

const sectionId = (id: string) => `uikit-${id}`;

const isDesktop = () => window.matchMedia("(min-width: 768px)").matches;

export default function UiKit() {
  const me = useMe();
  const location = useLocation();
  const { item: itemId } = useParams<{ item?: string }>();
  const [backTo] = useState(() => (location.state as { from?: string } | null)?.from ?? "/dev");
  const [initialId] = useState(itemId);
  const [demoClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }));

  if (me.isLoading) return <LoadingState />;
  if (!me.data?.user.isDeveloper) return <NotFound />;
  if (initialId && !ALL.some((entry) => entry.id === initialId)) return <NotFound />;

  return (
    <div className="min-h-screen md:flex">
      <KitNav backTo={backTo} initialId={initialId} />
      <main className="min-w-0 flex-1 p-4 md:px-10 md:py-8">
        <div className="mx-auto max-w-[1100px]">
          <QueryClientProvider client={demoClient}>
            <KitContent />
          </QueryClientProvider>
        </div>
      </main>
    </div>
  );
}

// Меню UI-кита.
function KitNav({ backTo, initialId }: { backTo: string; initialId?: string }) {
  const navigate = useNavigate();
  const [active, setActive] = useState(initialId ?? ALL[0]!.id);
  const [open, setOpen] = useState(false);
  const asideRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const lockRef = useRef<{ id: string; timer: number } | null>(null);

  const activeItem = ALL.find((entry) => entry.id === active) ?? ALL[0]!;

  const topOffset = useCallback(() => (isDesktop() ? 32 : (headerRef.current?.offsetHeight ?? 0) + 16), []);

  const unlock = useCallback(() => {
    if (lockRef.current) window.clearTimeout(lockRef.current.timer);
    lockRef.current = null;
  }, []);

  const scrollTo = useCallback(
    (id: string, behavior: ScrollBehavior) => {
      const section = document.getElementById(sectionId(id));
      if (!section) return;
      unlock();
      lockRef.current = { id, timer: window.setTimeout(unlock, 1200) };
      setActive(id);
      window.scrollTo({ top: section.getBoundingClientRect().top + window.scrollY - topOffset(), behavior });
    },
    [topOffset, unlock],
  );

  useEffect(() => {
    if (!initialId) return;
    let touched = false;
    const touch = () => (touched = true);
    const events = ["wheel", "touchstart", "keydown", "mousedown"] as const;
    for (const name of events) window.addEventListener(name, touch, { passive: true });
    const frame = window.requestAnimationFrame(() => scrollTo(initialId, "auto"));
    const again = window.setTimeout(() => !touched && scrollTo(initialId, "auto"), 400);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(again);
      for (const name of events) window.removeEventListener(name, touch);
    };
  }, [initialId, scrollTo]);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      if (lockRef.current) return;
      const edge = topOffset() + 8;
      let current = ALL[0]!.id;
      for (const entry of ALL) {
        const section = document.getElementById(sectionId(entry.id));
        if (section && section.getBoundingClientRect().top <= edge) current = entry.id;
        else if (section) break;
      }
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      setActive(atBottom && window.scrollY > 0 ? ALL[ALL.length - 1]!.id : current);
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    const onUserScroll = () => {
      if (lockRef.current) {
        unlock();
        onScroll();
      }
    };
    const onScrollEnd = () => lockRef.current && unlock();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("scrollend", onScrollEnd);
    window.addEventListener("wheel", onUserScroll, { passive: true });
    window.addEventListener("touchmove", onUserScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("scrollend", onScrollEnd);
      window.removeEventListener("wheel", onUserScroll);
      window.removeEventListener("touchmove", onUserScroll);
      if (frame) window.cancelAnimationFrame(frame);
      unlock();
    };
  }, [topOffset, unlock]);

  useEffect(() => {
    const path = `/uikit/${active}`;
    if (window.location.pathname !== path) window.history.replaceState(window.history.state, "", path + window.location.search);
  }, [active]);

  useEffect(() => {
    const aside = asideRef.current;
    const link = aside?.querySelector<HTMLElement>(`[data-kit-item="${active}"]`);
    if (!aside || !link || aside.scrollHeight <= aside.clientHeight) return;
    const box = aside.getBoundingClientRect();
    const rect = link.getBoundingClientRect();
    if (rect.top < box.top + 8) aside.scrollTop -= box.top + 8 - rect.top;
    else if (rect.bottom > box.bottom - 8) aside.scrollTop += rect.bottom - (box.bottom - 8);
  }, [active]);

  return (
    <aside
      ref={asideRef}
      className="sticky top-0 z-30 shrink-0 border-b border-rule bg-panel p-3 md:h-screen md:w-64 md:overflow-y-auto md:border-b-0 md:border-r"
    >
      <div ref={headerRef} className="flex items-center justify-between gap-2 px-2 py-2">
        <span className="font-semibold tracking-[-0.011em] text-ink">UI-кит</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="nav-item nav-item-sm max-w-[11rem] truncate md:hidden"
            aria-expanded={open}
            aria-controls="uikit-nav"
            onClick={() => setOpen((value) => !value)}
          >
            {activeItem.name} {open ? "▴" : "▾"}
          </button>
          <ThemeToggle />
        </div>
      </div>
      <div id="uikit-nav" className={`${open ? "block" : "hidden"} max-h-[70vh] overflow-y-auto md:block md:max-h-none md:overflow-visible`}>
        <button type="button" className="btn btn-ghost mb-3 gap-[.3rem] rounded-md py-[.3rem] pl-[.4rem] pr-[.6rem] text-[.8125rem] font-normal" onClick={() => navigate(backTo)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M15 18l-6-6 6-6" />
          </svg>
          Назад
        </button>
        <nav className="flex flex-col gap-4" aria-label="Элементы">
          {KIT.map((group) => (
            <div key={group.title}>
              <h2 className="mb-1 px-3 text-[0.75rem] font-semibold uppercase tracking-[.08em] text-faint">{group.title}</h2>
              <div className="flex flex-col gap-0.5">
                {group.items.map((entry) => (
                  <a
                    key={entry.id}
                    href={`/uikit/${entry.id}`}
                    data-kit-item={entry.id}
                    aria-current={entry.id === active ? "location" : undefined}
                    className={`nav-item ${entry.id === active ? "nav-item-active" : ""}`}
                    onClick={(e) => {
                      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                      e.preventDefault();
                      setOpen(false);
                      window.requestAnimationFrame(() => scrollTo(entry.id, "smooth"));
                    }}
                  >
                    {entry.name}
                  </a>
                ))}
              </div>
            </div>
          ))}
        </nav>
      </div>
    </aside>
  );
}

const KitContent = memo(function KitContent() {
  return (
    <>
      <header className="mb-10 border-b border-rule pb-5">
        <h1 className="text-[1.6rem] font-semibold tracking-[-0.015em] text-ink">UI-кит</h1>
        <p className="mt-2 max-w-[72ch] text-muted">
          Все элементы интерфейса панели и сайта.
        </p>
      </header>
      <div className="flex flex-col gap-16">
        {KIT.map((group) => (
          <KitGroupSection key={group.title} group={group} />
        ))}
      </div>
    </>
  );
});

function KitGroupSection({ group }: { group: KitGroup }) {
  const headingId = `uikit-group-${group.items[0]?.id ?? group.title}`;
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-8 border-b border-rule pb-2 text-[0.8125rem] font-semibold uppercase tracking-[.08em] text-faint">
        {group.title}
      </h2>
      <div className="flex flex-col gap-14">
        {group.items.map((entry) => (
          <KitItemSection key={entry.id} item={entry} />
        ))}
      </div>
    </section>
  );
}

function KitItemSection({ item }: { item: KitItem }) {
  const id = sectionId(item.id);
  return (
    <section id={id} aria-labelledby={`${id}-title`}>
      <header className="mb-5">
        <h3 id={`${id}-title`} className="text-[1.25rem] font-semibold tracking-[-0.012em] text-ink">
          {item.name}
        </h3>
      </header>
      <item.Component />
    </section>
  );
}
