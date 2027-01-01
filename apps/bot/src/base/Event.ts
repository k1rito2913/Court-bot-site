import type { ClientEvents } from "discord.js";
import type { CourtClient } from "../client/CourtClient";
import type { EventOptions } from "./types";

export abstract class Event<K extends keyof ClientEvents = keyof ClientEvents> {
  readonly name: K;
  readonly description: string;
  readonly once: boolean;

  constructor(
    protected readonly client: CourtClient,
    options: EventOptions<K>,
  ) {
    this.name = options.name;
    this.description = options.description;
    this.once = options.once ?? false;
  }

  abstract execute(...args: ClientEvents[K]): Promise<void>;
}
