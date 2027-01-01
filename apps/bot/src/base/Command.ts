import { PermissionsBitField, type AutocompleteInteraction, type ChatInputCommandInteraction } from "discord.js";
import type { CourtClient } from "../client/CourtClient";
import { Category, type CommandOptions } from "./types";

export abstract class Command {
  readonly name: string;
  readonly description: string;
  readonly category: Category;
  readonly options: object[];
  readonly defaultMemberPermissions: bigint;
  readonly dmPermission: boolean;
  readonly cooldown: number;
  readonly dev: boolean;
  readonly requiredScope: string | null;
  readonly allowStaff: boolean;
  readonly allowCourtMembers: boolean;

  constructor(
    protected readonly client: CourtClient,
    options: CommandOptions,
  ) {
    this.name = options.name;
    this.description = options.description;
    this.category = options.category;
    this.options = options.options ?? [];
    this.defaultMemberPermissions =
      options.defaultMemberPermissions ?? PermissionsBitField.Flags.UseApplicationCommands;
    this.dmPermission = options.dmPermission ?? false;
    this.cooldown = options.cooldown ?? 3;
    this.dev = options.dev ?? false;
    this.requiredScope = options.requiredScope ?? null;
    this.allowStaff = options.allowStaff ?? false;
    this.allowCourtMembers = options.allowCourtMembers ?? false;
  }

  abstract execute(interaction: ChatInputCommandInteraction): Promise<void>;

  async autocomplete(_interaction: AutocompleteInteraction): Promise<void> {
  }
}
