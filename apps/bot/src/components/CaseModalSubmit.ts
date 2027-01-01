import { MessageFlags, userMention, type ModalSubmitInteraction } from "discord.js";
import type { ComponentHandler, ComponentInteraction } from "../base/types";
import type { CourtClient } from "../client/CourtClient";
import { formatHearingMoment, hearingPlaceLabel } from "@court/core";
import { CASE_MODAL_PREFIX, FIELD, HEARING_NONE, PANEL_NONE } from "../lib/caseModal";
import type { CourtMemberOption } from "../client/services";
import { combineHearing } from "../lib/hearing";
import { isDiscordId } from "@court/shared";

// Окно управления делом.
export default class CaseModalSubmit implements ComponentHandler {
  readonly prefix = CASE_MODAL_PREFIX;

  async execute(
    interaction: ComponentInteraction,
    args: string[],
    client: CourtClient,
  ): Promise<void> {
    if (!interaction.isModalSubmit()) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const caseId = args[0];
    if (!caseId || !interaction.guildId) return;

    const server = await client.services.servers.getByGuildId(interaction.guildId);
    if (!server) {
      await interaction.editReply("Сервер не зарегистрирован в системе.");
      return;
    }

    const assigned = await client.services.caseAdmin.listAssignedTo(server.id, interaction.user.id);
    const picked = assigned.find((item) => item.caseId === caseId);

    if (!picked) {
      await interaction.editReply("Это обращение больше не назначено на вас.");
      return;
    }

    const current = await client.services.caseAdmin.getManageState(caseId);

    const done: string[] = [];
    const isDeveloper = client.isDeveloper(interaction.user.id);

    const log = (action: string, summary: string, after: unknown): Promise<void> =>
      client.services.audit({
        serverId: server.id,
        actorDiscordId: interaction.user.id,
        actorRole: null,
        isDeveloper,
        action,
        entity: "case",
        entityId: caseId,
        summary,
        after,
      });

    const courtMembers = await client.services.caseAdmin.listCourtMembers(server.id);
    const inCourt = (memberId: string) =>
      courtMembers.find((m) => m.memberId === memberId) ?? null;

    const panelChoice = selectValue(interaction, FIELD.panelJudge);

    if (panelChoice === PANEL_NONE) {
      const { removed } = await client.services.caseAdmin.removePanelJudges({
        serverId: server.id,
        caseId,
        actorUserId: interaction.user.id,
      });

      if (removed > 0) {
        done.push("коллегия снята, рассмотрение единоличное");
        await log(
          "CASE_COLLEGIAL_SET",
          `Коллегия по «${picked.title}» снята`,
          { isCollegial: false },
        );
      }
    } else if (panelChoice) {
      const candidate = inCourt(panelChoice);

      if (!candidate) {
        client.logger.warn(
          { caseId, memberId: panelChoice, actor: interaction.user.id },
          "Выбран судья коллегии вне состава суда — назначение отклонено",
        );
        done.push("выбранного судьи нет в составе суда — коллегия не изменена");
      } else {
        const result = await client.services.caseAdmin.addPanelJudge({
          serverId: server.id,
          caseId,
          memberId: candidate.memberId,
          actorUserId: interaction.user.id,
        });

        if (result.assigned) {
          done.push(`судья коллегии — ${person(candidate)}`);
          await log(
            "CASE_COLLEGIAL_SET",
            `В коллегию по «${picked.title}» добавлен ${candidate.displayName}`,
            { isCollegial: true, memberId: candidate.memberId },
          );
        } else {
          done.push(result.reason ?? "судью коллегии добавить не удалось");
        }
      }
    }

    const secretaryChoice = selectValue(interaction, FIELD.secretary);
    if (secretaryChoice) {
      const candidate = inCourt(secretaryChoice);

      if (!candidate) {
        client.logger.warn(
          { caseId, memberId: secretaryChoice, actor: interaction.user.id },
          "Выбран секретарь вне состава суда — назначение отклонено",
        );
        done.push("выбранного сотрудника нет в составе суда — секретарь не назначен");
      } else {
        const result = await client.services.caseAdmin.assign({
          serverId: server.id,
          caseId,
          memberId: candidate.memberId,
          role: "SECRETARY",
          actorUserId: interaction.user.id,
          replace: true,
        });

        if (result.assigned) {
          done.push(`секретарь — ${person(candidate)}`);
          await log(
            "CASE_SECRETARY_SET",
            `Секретарём по «${picked.title}» назначен ${candidate.displayName}`,
            { memberId: candidate.memberId },
          );
        } else {
          done.push(result.reason ?? "секретаря назначить не удалось");
        }
      }
    }

    const place = selectValue(interaction, FIELD.hearingPlace);
    const pickedHearing = selectValue(interaction, FIELD.hearingAt);

    let nextWhen: Date | null | undefined;
    if (pickedHearing === HEARING_NONE) {
      if (current?.hearingAt) nextWhen = null;
    } else if (pickedHearing) {
      const [date, time] = pickedHearing.split(" ");
      const when = date && time ? combineHearing(date, time) : null;
      if (!when) done.push(`дату и время «${pickedHearing}» принять не удалось`);
      else if (when.getTime() !== (current?.hearingAt?.getTime() ?? 0)) nextWhen = when;
    }

    const placeChanged = Boolean(place && place !== current?.hearingPlace);

    if (nextWhen !== undefined || placeChanged) {
      const result = await client.services.caseAdmin.updateHearing({
        serverId: server.id,
        caseId,
        when: nextWhen,
        ...(placeChanged && place ? { place } : {}),
        actorDiscordUserId: interaction.user.id,
      });

      if (!result.ok) {
        done.push(`заседание не изменено — ${result.reason}`);
      } else if (result.changed) {
        if (placeChanged && place && nextWhen !== null) {
          done.push(`место — ${hearingPlaceLabel(place) ?? place}`);
          await log(
            "CASE_HEARING_PLACE_SET",
            `Место проведения по «${picked.title}»: ${hearingPlaceLabel(place) ?? place}`,
            { hearingPlace: place },
          );
        }

        if (nextWhen === null) {
          done.push("заседание отменено");
          await log("CASE_HEARING_CLEARED", `Заседание по «${picked.title}» отменено`, null);
        } else if (nextWhen) {
          done.push(`заседание — ${formatHearingMoment(nextWhen)} МСК`);
          await log(
            "CASE_HEARING_SET",
            `Заседание по «${picked.title}» назначено на ${pickedHearing}`,
            { hearingAt: nextWhen.toISOString() },
          );
        }
      }
    }


    const statusId = selectValue(interaction, FIELD.status);
    if (statusId && statusId !== picked.statusId) {
      const statuses = await client.services.statuses.list(server.id);
      const status = statuses.find((s) => s.id === statusId);

      if (status) {
        const result = await client.services.caseAdmin.setStatus({
          serverId: server.id,
          caseId,
          statusId,
          actorUserId: interaction.user.id,
          actorRoleIds: roleIdsOf(interaction),
        });

        if (result.awaitingApproval) {
          done.push(
            result.reason ??
              `«${status.name}» — окончательное решение, запрос ушёл ПВС и ЗПВС`,
          );
        } else if (result.changed) {
          done.push(`статус — **${status.name}**`);
        } else if (result.reason) {
          done.push(`статус не изменён — ${result.reason}`);
        }

        if (result.changed || result.awaitingApproval) await log(
          result.changed ? "CASE_STATUS_CHANGED" : "CASE_STATUS_REQUESTED",
          result.changed
            ? `Статус «${picked.title}» изменён на «${status.name}» (через бота)`
            : `Запрошено подтверждение статуса «${status.name}» по «${picked.title}»`,
          { statusId },
        );
      }
    }

    await client.services.sync.caseChanged(caseId);

    await interaction.editReply(
      done.length > 0 ? `Готово: ${done.join(", ")}.` : "Ничего не изменилось.",
    );
  }
}

function selectValue(interaction: ModalSubmitInteraction, customId: string): string | null {
  try {
    return interaction.fields.getStringSelectValues(customId)[0] ?? null;
  } catch {
    return null;
  }
}

function person(member: CourtMemberOption): string {
  return isDiscordId(member.discordUserId)
    ? userMention(member.discordUserId)
    : member.displayName;
}

function roleIdsOf(interaction: ComponentInteraction): string[] {
  const roles = interaction.member?.roles;
  if (!roles) return [];
  return Array.isArray(roles) ? roles : [...roles.cache.keys()];
}
