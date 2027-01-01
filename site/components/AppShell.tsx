"use client";

import { usePathname } from "next/navigation";
import TopBar from "@/components/TopBar";
import { ConfirmProvider } from "@/components/ui/ConfirmDialog";
import { ToastProvider } from "@/components/ui/Toast";

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const bare = pathname.startsWith("/auth/") || pathname.startsWith("/render/") || pathname === "/no-access" || pathname.endsWith("/packet");

  return (
    <ToastProvider>
      <ConfirmProvider>
        {bare ? (
          children
        ) : (
          <div className="min-h-screen flex flex-col bg-canvas print:block print:bg-white">
            <TopBar />
            <div className="min-w-0 flex-1 [transition:padding-right_.28s_cubic-bezier(.2,.8,.2,1)] has-[.bookmarks-sidebar.is-open]:pr-[min(340px,92vw)] print:block print:bg-white">{children}</div>
          </div>
        )}
      </ConfirmProvider>
    </ToastProvider>
  );
}
