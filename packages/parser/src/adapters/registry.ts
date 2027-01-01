import type { Logger } from "@court/shared";
import { HttpClient, type HttpClientOptions } from "../http";
import type { AdapterOptions, ForumAdapter } from "../types";
import { XenForoAdapter } from "./xenforo";

export type AdapterKey = "xenforo-html";

export interface AdapterFactoryInput extends AdapterOptions {
  adapter: string;
  http: HttpClientOptions;
  logger?: Logger;
}

// Адаптеры форума.
const FACTORIES: Record<string, (input: AdapterFactoryInput) => ForumAdapter> = {
  "xenforo-html": (input) =>
    new XenForoAdapter(new HttpClient(input.http), input),
};

export function createAdapter(input: AdapterFactoryInput): ForumAdapter {
  const factory = FACTORIES[input.adapter];
  if (!factory) {
    throw new Error(
      `Неизвестный адаптер парсера: ${input.adapter}. Доступные: ${Object.keys(FACTORIES).join(", ")}`,
    );
  }
  return factory(input);
}

export const availableAdapters = (): string[] => Object.keys(FACTORIES);
