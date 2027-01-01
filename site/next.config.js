require("./scripts/load-env.cjs");


// CSP для API.
const apiCsp = ["default-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", "sandbox"].join("; ");

// Публичные страницы панели.
const panelOrigin = (process.env.PANEL_INTERNAL_URL || process.env.PUBLIC_WEB_URL || "").replace(/\/+$/, "");

const calendarPublicUrl = (process.env.CALENDAR_PUBLIC_URL || "").replace(/\/+$/, "");

const panelPublicRoutes = panelOrigin
  ? [
      ...(calendarPublicUrl ? [] : [{ source: "/calendar", destination: `${panelOrigin}/calendar` }]),
      { source: "/report/:slug", destination: `${panelOrigin}/report/:slug` },
      { source: "/bonus/:id", destination: `${panelOrigin}/bonus/:id` },
      { source: "/api/public/calendar", destination: `${panelOrigin}/api/public/calendar` },
      { source: "/api/public/reports/:slug", destination: `${panelOrigin}/api/public/reports/:slug` },
      { source: "/api/public/bonus/:id", destination: `${panelOrigin}/api/public/bonus/:id` },
      { source: "/api/app/settings", destination: `${panelOrigin}/api/app/settings` },
    ]
  : [];

const panelAssets = panelOrigin ? [{ source: "/assets/:path*", destination: `${panelOrigin}/assets/:path*` }] : [];

const courtServerPackages = /^@court\/(core|db|notifications|parser|shared)(\/|$)/;

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  transpilePackages: ["@court/ui"],
  serverExternalPackages: [
    "@court/core",
    "@court/db",
    "@court/notifications",
    "@court/parser",
    "@court/shared",
    "@prisma/client",
    "@prisma/adapter-pg",
    "pg",
    "discord.js",
    "@discordjs/rest",
    "@discordjs/ws",
    "pino",
    "pino-pretty",
    "playwright",
    "playwright-core",
  ],
  webpack(config, { isServer, nextRuntime }) {
    if (isServer) {
      const externals = Array.isArray(config.externals) ? config.externals : [];
      const courtExternals =
        nextRuntime === "nodejs"
          ? [({ request }, callback) => (courtServerPackages.test(request ?? "") ? callback(null, `commonjs ${request}`) : callback())]
          : [];
      config.externals = [...courtExternals, ...externals, "pg-native"];
    }
    return config;
  },
  async redirects() {
    return [
      { source: "/documents", destination: "/docflow", permanent: true },
      { source: "/documents/:path*", destination: "/docflow/:path*", permanent: true },
      ...(calendarPublicUrl ? [{ source: "/calendar", destination: `${calendarPublicUrl}/`, permanent: true }] : []),
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [{ source: "/uploads/:path*", destination: "/api/uploads/:path*" }],
      afterFiles: panelPublicRoutes,
      fallback: panelAssets,
    };
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
      {
        source: "/api/:path*",
        headers: [
          { key: "Content-Security-Policy", value: apiCsp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
      {
        // Кэш листов.
        source: "/api/images/:name",
        headers: [{ key: "Cache-Control", value: "private, max-age=31536000, immutable" }],
      },
      {
        source: "/api/avatars/:id",
        headers: [{ key: "Cache-Control", value: "private, max-age=3600" }],
      },
    ];
  },
};

module.exports = nextConfig;
