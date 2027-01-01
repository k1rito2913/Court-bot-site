"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useTransition } from "react";
import type { SessionUser } from "@/lib/session-user";

type ViewerContext = {
  viewer: SessionUser | null;
  refreshViewer: () => void;
  refreshing: boolean;
};

const Context = createContext<ViewerContext>({ viewer: null, refreshViewer: () => undefined, refreshing: false });

export function ViewerProvider({ viewer, children }: { viewer: SessionUser | null; children: React.ReactNode }) {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  const refreshViewer = useCallback(() => start(() => router.refresh()), [router]);
  return <Context.Provider value={{ viewer, refreshViewer, refreshing }}>{children}</Context.Provider>;
}

export const useViewer = () => useContext(Context);
