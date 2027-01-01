export const silentEconomyLogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => silentEconomyLogger,
} as never;

export { EconomyService } from "@court/core";
