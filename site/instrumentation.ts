import type { Instrumentation } from "next";

// Старт сайта.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startFeedSender } = await import("./lib/render/feed");
    startFeedSender();
    const { startSiteHeartbeat } = await import("./lib/heartbeat");
    startSiteHeartbeat();
  }
}

// Ошибки в журнал.
export const onRequestError: Instrumentation.onRequestError = async (error, request) => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { recordSiteError } = await import("./lib/heartbeat");
    recordSiteError(error, request.path, request.method);
  }
};
