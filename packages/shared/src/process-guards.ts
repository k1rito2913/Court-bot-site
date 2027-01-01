import type { Logger } from "./logger";

// Глобальные обработчики ошибок.
export function installProcessGuards(logger: Logger): void {
  process.on("unhandledRejection", (reason) => {
    logger.error(
      { err: reason instanceof Error ? reason.message : String(reason), stack: reason instanceof Error ? reason.stack : undefined },
      "Необработанный отказ промиса",
    );
  });

  process.on("uncaughtException", (err) => {
    logger.fatal({ err: err.message, stack: err.stack }, "Необработанное исключение — процесс будет перезапущен");
    setTimeout(() => process.exit(1), 200).unref();
  });
}
