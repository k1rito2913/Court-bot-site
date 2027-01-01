import type {
  AutocompleteInteraction,
  ButtonInteraction,
  ChatInputCommandInteraction,
  ClientEvents,
  ModalSubmitInteraction,
  StringSelectMenuInteraction,
} from "discord.js";
import type { CourtClient } from "../client/CourtClient";

export enum Category {
  Staff = "Состав",
  Cases = "Обращения",
  Admin = "Администрирование",
  Developer = "Разработка",
}

export interface CommandOptions {
  name: string;
  description: string;
  category: Category;
  options?: object[];
  defaultMemberPermissions?: bigint;
  dmPermission?: boolean;
  cooldown?: number;
  dev?: boolean;
  requiredScope?: string;
  allowStaff?: boolean;
  allowCourtMembers?: boolean;
}

export interface EventOptions<K extends keyof ClientEvents = keyof ClientEvents> {
  name: K;
  description: string;
  once?: boolean;
}

export type ComponentInteraction =
  | ButtonInteraction
  | ModalSubmitInteraction
  | StringSelectMenuInteraction;

export interface ComponentHandler {
  readonly prefix: string;
  execute(
    interaction: ComponentInteraction,
    args: string[],
    client: CourtClient,
  ): Promise<void>;
}

export type { AutocompleteInteraction, ChatInputCommandInteraction };
