"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { retryAvatar } from "@court/ui/avatar";
import ThemeToggle from "@/components/ThemeToggle";
import { useViewer } from "@/components/ViewerProvider";

// Навигация.
const NAV: { href: string; label: string; need: "judge" | "leadership" | "user" | "roster" }[] = [
  { href: "/docket", label: "Заседания", need: "roster" },
  { href: "/cases", label: "Обращения", need: "judge" },
  { href: "/docflow", label: "Документооборот", need: "judge" },
  { href: "/warrants", label: "Ордера", need: "judge" },
  { href: "/people", label: "Досье", need: "judge" },
  { href: "/registry", label: "Реестр", need: "judge" },
];

export default function TopBar() {
  const pathname = usePathname();
  const router = useRouter();
  const { viewer: me } = useViewer();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const userBox = useRef<HTMLDivElement>(null);
  const navBox = useRef<HTMLDivElement>(null);

  const [menusFor, setMenusFor] = useState(pathname);
  if (menusFor !== pathname) {
    setMenusFor(pathname);
    setMenu(false);
    setOpen(false);
  }

  useEffect(() => {
    if (!open && !menu) return;
    const away = (event: MouseEvent) => {
      const target = event.target as Node;
      if (open && userBox.current && !userBox.current.contains(target)) setOpen(false);
      if (menu && navBox.current && !navBox.current.contains(target)) setMenu(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      setMenu(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, menu]);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/auth/login");
    router.refresh();
  }

  const visible = NAV.filter((link) => (link.need === "roster" && me?.access.inRoster) || link.need === "user" || (link.need === "judge" && me?.access.isJudge) || (link.need === "leadership" && me?.access.isLeadership));

  return (
    <header className="sticky top-0 z-40 flex items-center gap-3 h-14 py-0 px-4 bg-panel border-b border-b-rule max-[1023px]:h-auto max-[1023px]:min-h-14 max-[1023px]:flex-wrap max-[1023px]:py-[.55rem] max-[1023px]:px-3 print:hidden!">
      <div ref={navBox} className="contents">
        {me?.access.inRoster ? (
          <button type="button" className="btn-icon-box hidden size-9 text-ink max-lg:inline-grid" aria-label="Меню" aria-expanded={menu} onClick={() => setMenu((v) => !v)}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
        ) : null}
        <Link href="/cases" className="shrink-0 text-[1.05rem] font-bold text-ink tracking-[-.01em]">
          SA Court
        </Link>
        {visible.length > 0 ? (
          <nav className={`flex min-w-0 flex-1 items-center gap-[.1rem] overflow-x-auto scrollbar-none max-[1023px]:w-full max-[1023px]:basis-full max-[1023px]:flex-wrap max-[1023px]:overflow-visible max-[1023px]:pt-[.35rem] [&::-webkit-scrollbar]:hidden ${menu && me?.access.inRoster ? "" : "max-[1023px]:hidden"}`}>
            {visible.map((link) => {
              const active = pathname === link.href || pathname.startsWith(`${link.href}/`);
              return (
                <Link key={link.href} href={link.href} className={`whitespace-nowrap rounded-md px-[.62rem] py-[.38rem] text-[.875rem] font-semibold hover:bg-inset hover:text-ink focus-visible:-outline-offset-2 ${active ? "bg-accent-soft text-accent" : "text-muted"}`} onClick={() => setMenu(false)}>
                  {link.label}
                </Link>
              );
            })}
          </nav>
        ) : null}
      </div>
      <div className="flex items-center gap-[.6rem] ml-auto shrink-0">
        <ThemeToggle />
        {me ? (
          <div className="relative" ref={userBox}>
            <button type="button" className="inline-flex items-center gap-2 max-w-64 py-[.2rem] pr-[.7rem] pl-1 border border-rule rounded-[999px] bg-panel text-[.8rem] hover:bg-inset" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              {me.user.avatarUrl ? (
                <img src={me.user.avatarUrl} onError={retryAvatar} alt="" className="grid w-7 h-7 place-items-center rounded-[999px] bg-accent-soft text-accent font-bold text-[.78rem] object-cover" />
              ) : (
                <span className="grid w-7 h-7 place-items-center rounded-[999px] bg-accent-soft text-accent font-bold text-[.78rem]">{me.user.name.charAt(0).toUpperCase()}</span>
              )}
              <span className="min-w-0 text-left [&_b]:block [&_b]:font-[650] [&_b]:leading-[1.15] [&_span]:block [&_span]:text-muted [&_span]:text-[.7rem] max-[1023px]:hidden">
                <b className="truncate">{me.user.name}</b>
                <span className="truncate">{me.access.label}</span>
              </span>
            </button>
            {open ? (
              <div className="dropdown-menu absolute right-0 top-[calc(100%+.4rem)] z-50 w-[220px]" role="menu">
                {me.panelUrl && (
                  <a href={me.panelUrl} role="menuitem" target="_blank" rel="noreferrer">
                    К управлению
                  </a>
                )}
                <button type="button" role="menuitem" onClick={logout}>
                  Выйти
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <Link href="/auth/login" className={`btn btn-secondary py-1.5!`}>
            Войти
          </Link>
        )}
      </div>
    </header>
  );
}
