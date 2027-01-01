import { LabelBuilder, ModalBuilder, TextInputBuilder } from "@discordjs/builders";
import { TextInputStyle } from "discord-api-types/v10";

export const REHABILITATION_MODAL_PREFIX = "legal-rehab:submit";
export const PAROLE_MODAL_PREFIX = "parole:submit";

export const REHABILITATION_FIELD = {
  subjectNickname: "subject-nickname",
  subjectPassport: "subject-passport",
  amount: "amount",
  documentUrl: "document-url",
} as const;

export const PAROLE_FIELD = {
  subjectNickname: "subject-nickname",
  subjectPassport: "subject-passport",
  articles: "articles",
  amount: "amount",
  documentUrl: "document-url",
} as const;

interface FieldSpec {
  id: string;
  label: string;
  placeholder?: string;
  required: boolean;
  style?: TextInputStyle;
  maxLength?: number;
}

function field(spec: FieldSpec): LabelBuilder {
  const input = new TextInputBuilder()
    .setCustomId(spec.id)
    .setStyle(spec.style ?? TextInputStyle.Short)
    .setRequired(spec.required)
    .setMaxLength(spec.maxLength ?? 100);

  if (spec.placeholder) input.setPlaceholder(spec.placeholder);

  return new LabelBuilder().setLabel(spec.label).setTextInputComponent(input);
}

export function buildRehabilitationModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(REHABILITATION_MODAL_PREFIX)
    .setTitle("Юридическая реабилитация")
    .setLabelComponents(
      field({
        id: REHABILITATION_FIELD.subjectNickname,
        label: "Nickname реабилитированного",
        placeholder: "Name Surname",
        required: true,
      }),
      field({
        id: REHABILITATION_FIELD.subjectPassport,
        label: "Паспорт игрока",
        placeholder: "123456",
        required: true,
        maxLength: 50,
      }),
      field({
        id: REHABILITATION_FIELD.amount,
        label: "Сумма, которую заплатил осуждённый",
        placeholder: "100000",
        required: true,
        maxLength: 20,
      }),
      field({
        id: REHABILITATION_FIELD.documentUrl,
        label: "Ссылка на заявление",
        placeholder: "https://forum.example/threads/...",
        required: true,
        maxLength: 300,
      }),
    );
}

export function buildParoleModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(PAROLE_MODAL_PREFIX)
    .setTitle("УДО")
    .setLabelComponents(
      field({
        id: PAROLE_FIELD.subjectNickname,
        label: "Nickname освобождённого",
        placeholder: "Name Surname",
        required: true,
      }),
      field({
        id: PAROLE_FIELD.subjectPassport,
        label: "Паспорт игрока",
        placeholder: "123456",
        required: true,
        maxLength: 50,
      }),
      field({
        id: PAROLE_FIELD.articles,
        label: "Статьи, по которым осуждено лицо",
        placeholder: "ст. 158 ч.2, ст. 161",
        required: true,
        style: TextInputStyle.Paragraph,
        maxLength: 500,
      }),
      field({
        id: PAROLE_FIELD.amount,
        label: "Сумма, которую заплатил осуждённый",
        placeholder: "50000",
        required: true,
        maxLength: 20,
      }),
      field({
        id: PAROLE_FIELD.documentUrl,
        label: "Ссылка на заявление / доказательства",
        placeholder: "https://forum.example/threads/...",
        required: true,
        maxLength: 300,
      }),
    );
}
