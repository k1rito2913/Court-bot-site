import "@fontsource/marck-script/400.css";
import "@fontsource-variable/inter";
// Шрифты своих шаблонов листа (редактор в панели подключает те же).
import "@fontsource-variable/montserrat";
import "@fontsource/pt-serif/400.css";
import "@fontsource/pt-serif/700.css";
import "@xyflow/react/dist/style.css";
import "./globals.css";
import AppShell from "@/components/AppShell";
import { ThemeProvider } from "@/components/ThemeProvider";
import { ViewerProvider } from "@/components/ViewerProvider";
import SelectEnterGuard from "@/components/SelectEnterGuard";
import Watermark67 from "@/components/Watermark67";
import { THEME_BOOT_SCRIPT } from "@court/ui/shared-prefs";
import favicon from "@court/ui/favicon.ico";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { getViewer } from "@/lib/access";
import { NONCE_HEADER } from "@/lib/csp";
import { toSessionUser } from "@/lib/session-user";
import { siteUrl } from "@/lib/env";

export const metadata: Metadata = {
  title: { default: "SA Court — судебная система штата Сан-Андреас", template: "%s" },
  applicationName: "SA Court",
  metadataBase: new URL(siteUrl()),
  robots: { index: false, follow: false },
  icons: { icon: favicon.src },
};

// Корневой layout.
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  const viewer = await getViewer().catch(() => null);
  return (
    <html lang="ru" suppressHydrationWarning>
      <head>
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: THEME_BOOT_SCRIPT,
          }}
        />
      </head>
      <body className="m-0 bg-canvas text-ink print:bg-white! print:text-[#111]!">
        <ViewerProvider viewer={viewer ? toSessionUser(viewer) : null}>
          <ThemeProvider cookieDomain={process.env.SESSION_COOKIE_DOMAIN || null}>
            <AppShell>{children}</AppShell>
          </ThemeProvider>
          <Watermark67 />
          <SelectEnterGuard />
        </ViewerProvider>
      </body>
    </html>
  );
}
