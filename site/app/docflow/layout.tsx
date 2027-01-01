import type { Metadata } from "next";
import { requirePage } from "@/lib/access";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Документооборот" };

export default async function SectionLayout({ children }: { children: React.ReactNode }) {
  await requirePage("judge");
  return <>{children}</>;
}
