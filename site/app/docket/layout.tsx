import type { Metadata } from "next";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Заседания" };

export default function SectionLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
