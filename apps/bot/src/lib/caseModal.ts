import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
} from "@discordjs/builders";
import type { AssignedCaseView, CourtMemberOption, StatusView } from "../client/services";
import { SELECT_LIMITS, unique } from "./selectOptions";
import { HEARING_PLACES, hearingPlaceLabel } from "@court/core";
import { hearingDateTimeOptions } from "./hearing";

export const CASE_MODAL_PREFIX = "case-manage:save";

export const FIELD = {
  status: "status",
  panelJudge: "panel-judge",
  secretary: "secretary",
  hearingAt: "hearing-at",
  hearingPlace: "hearing-place",
} as const;

export const HEARING_NONE = "none";

export const PANEL_NONE = "none";

export function buildCaseModal(input: {
  caseView: AssignedCaseView;
  statuses: StatusView[];
  courtMembers: CourtMemberOption[];
  presidingMemberId: string | null;
  panelMemberIds: string[];
  secretaryMemberId: string | null;
  hearing: { date: string; time: string };
  hearingPlace: string | null;
  now?: Date;
}): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(`${CASE_MODAL_PREFIX}:${input.caseView.caseId}`)
    .setTitle(truncate(input.caseView.title, 45));

  const currentHearing =
    input.hearing.date && input.hearing.time
      ? `${input.hearing.date} ${input.hearing.time}`
      : null;

  const dateTimeOptions = hearingDateTimeOptions(
    input.now ?? new Date(),
    currentHearing,
  );

  const busy = new Set(
    [input.presidingMemberId, ...input.panelMemberIds].filter(
      (id): id is string => id !== null,
    ),
  );

  const panelCandidates = input.courtMembers.filter((m) => !busy.has(m.memberId));

  const secretaryCandidates = input.courtMembers.filter(
    (m) => m.memberId !== input.secretaryMemberId,
  );

  const statusOptions = input.statuses
    .slice(0, 25)
    .map((status) =>
      new StringSelectMenuOptionBuilder()
        .setLabel(truncate(status.name, 100))
        .setValue(status.id)
        .setDefault(status.id === input.caseView.statusId)
        .setDescription(
          status.requiresApproval
            ? "Окончательное решение — нужно подтверждение ПВС или ЗПВС"
            : "Рабочий статус",
        ),
    );

  const fields: LabelBuilder[] = [];

  if (statusOptions.length > 0) {
    fields.push(
    new LabelBuilder()
      .setLabel("Статус обращения")
      .setDescription(
        "Окончательные решения уходят на подтверждение ПВС или ЗПВС",
      )
      .setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId(FIELD.status)
          .setRequired(false)
          .setPlaceholder("Оставить как есть")
          .addOptions(statusOptions),
      ),
    );
  }

  const panelOptions = [
    ...(input.panelMemberIds.length > 0
      ? [
          new StringSelectMenuOptionBuilder()
            .setLabel("Убрать коллегию")
            .setDescription("Рассмотрение снова единоличное")
            .setValue(PANEL_NONE),
        ]
      : []),
    ...memberOptions(panelCandidates),
  ];

  if (panelOptions.length > 0) {
    fields.push(
    new LabelBuilder()
      .setLabel("Судья коллегии")
      .setDescription("Дело станет коллегиальным. Список — состав суда из базы")
      .setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId(FIELD.panelJudge)
          .setRequired(false)
          .setPlaceholder(panelPlaceholder(input))
          .addOptions(panelOptions),
      ),
    );
  }

  const secretaryOptions = memberOptions(secretaryCandidates);

  if (secretaryOptions.length > 0) {
    fields.push(
    new LabelBuilder()
      .setLabel("Секретарь суда")
      .setDescription("Список — состав суда из базы")
      .setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId(FIELD.secretary)
          .setRequired(false)
          .setPlaceholder("Не менять")
          .addOptions(secretaryOptions),
      ),
    );
  }

  fields.push(
    new LabelBuilder()
      .setLabel("Дата и время заседания")
      .setDescription("Московское время")
      .setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId(FIELD.hearingAt)
          .setRequired(false)
          .setPlaceholder(currentHearing ?? "Не менять")
          .addOptions(hearingOptions(dateTimeOptions, currentHearing)),
      ),

    new LabelBuilder()
      .setLabel("Место проведения суда")
      .setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId(FIELD.hearingPlace)
          .setRequired(false)
          .setPlaceholder(
            hearingPlaceLabel(input.hearingPlace) ?? "Не выбрано",
          )
          .addOptions(
            HEARING_PLACES.map((place) =>
              new StringSelectMenuOptionBuilder()
                .setLabel(place.label)
                .setValue(place.value)
                .setDefault(place.value === input.hearingPlace),
            ),
          ),
      ),
  );

  modal.addLabelComponents(...fields);

  return modal;
}

function memberOptions(members: CourtMemberOption[]): StringSelectMenuOptionBuilder[] {
  return unique(members, (m) => m.memberId)
    .slice(0, SELECT_LIMITS.options - 1)
    .map((member) => {
      const option = new StringSelectMenuOptionBuilder()
        .setLabel(truncate(member.displayName, SELECT_LIMITS.label))
        .setValue(member.memberId);

      if (member.positions.length > 0) {
        option.setDescription(
          truncate(member.positions.join(", "), SELECT_LIMITS.description),
        );
      }

      return option;
    });
}

function hearingOptions(
  slots: { label: string; description: string; value: string }[],
  currentHearing: string | null,
): StringSelectMenuOptionBuilder[] {
  const none = new StringSelectMenuOptionBuilder()
    .setLabel("Не назначать заседание")
    .setDescription("Убрать назначенное заседание")
    .setValue(HEARING_NONE);

  const times = unique(slots, (slot) => slot.value)
    .filter((slot) => slot.value !== HEARING_NONE)
    .slice(0, SELECT_LIMITS.options - 1)
    .map((slot) =>
      new StringSelectMenuOptionBuilder()
        .setLabel(truncate(slot.label, SELECT_LIMITS.label))
        .setDescription(truncate(slot.description, SELECT_LIMITS.description))
        .setValue(slot.value)
        .setDefault(slot.value === currentHearing),
    );

  return [none, ...times];
}

function panelPlaceholder(input: { panelMemberIds: string[] }): string {
  return input.panelMemberIds.length > 0
    ? `Сейчас в коллегии: ${input.panelMemberIds.length}`
    : "Единоличное рассмотрение";
}

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;
