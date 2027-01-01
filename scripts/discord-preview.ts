import { config } from "dotenv";
import {
  ComponentType, MessageFlags, REST, Routes, type APIMessage, type ContainerBuilder,
} from "discord.js";
import type { PendingNotificationRecord } from "@court/core";
import {
  buildApprovalEmbed, buildCaseEmbed, buildFormResponseEmbeds,
  buildNotificationEmbed, buildParolePostEmbed, buildReassignmentEmbed, buildRehabilitationPostEmbed,
  buildStaffEmbeds, buildWorkloadEmbed, leadLineFor, reassignmentLine, type ApprovalView,
} from "@court/notifications";
import { buildCaseInfoEmbed } from "../packages/notifications/src/embeds/caseInfo.embed";
import { buildHearingAnnouncementEmbed, buildHearingCancelledEmbed } from "../packages/notifications/src/embeds/hearing.embed";
import { componentMessage } from "../packages/notifications/src/message-components";
import { buildCasePicker } from "../apps/bot/src/lib/caseStatusView";

const channelId = "1587256638232858784";

function previews(botId: string) {
  const title = "Тестовое обращение №FC-042";
  const url = "https://example.com/cases/42";
  const statusName = "Новое обращение";
  const date = new Date("2026-12-28T23:43:00Z");
  const member = { memberId: "preview", discordUserId: botId, displayName: "Justice" };
  const judge = { presidingJudgeDiscordId: botId, presidingJudgeName: member.displayName,
    assignedAt: date, statusName, isCollegial: false, panelJudges: [], secretaries: [], hearingAt: null };
  const actor = { actorDiscordId: botId, assigneeDiscordId: botId };
  const topic = { caseTitle: title, caseUrl: url };
  const notification = (eventType: string, extra: Record<string, unknown> = {}): PendingNotificationRecord => ({
    id: "preview", serverId: "preview", eventType, dedupeKey: "preview", attempts: 0,
    channelId, channelKind: "TEXT", mentions: [], isEnabled: true, payload: { ...topic, ...extra },
  });
  const assignment = notification("JUDGE_ASSIGNED", actor);
  const hearing = {
    ...topic, presidingJudge: member, panelJudges: [], secretaries: [], guardRoleIds: [],
    plaintiffs: [{ displayName: "Алекс Морган" }], defendants: [{ displayName: "Джон Смит" }],
    prosecutor: null, hearingAt: date, hearingPlace: null, isOpen: true,
  };
  const approval: ApprovalView = {
    ...topic, approvalId: "preview", requestedByDiscordId: botId, statusName: "Рассмотрено",
    decision: null, inThread: false,
  };
  const decision = { deciderDiscordId: botId, decidedAt: date };
  const submission = {
    submittedByDiscordId: botId, submittedByName: member.displayName, subjectNickname: "Алекс Морган",
    subjectPassport: "123456", amountCents: 5000000, documentUrl: url, createdAt: date,
  };
  const picker = buildCasePicker([
    { caseId: "42", title, url, statusId: null, statusName, roles: ["JUDGE"] },
    { caseId: "43", title: "Тестовая жалоба №FC-043", url: "https://example.com/cases/43",
      statusId: null, statusName: "На рассмотрении", roles: ["SECRETARY"] },
  ]);

  const messages: { name: string; body: ReturnType<typeof componentMessage> }[] = [];
  function add(name: string, cards: ContainerBuilder[], lead = "", actions: ReturnType<typeof componentMessage>["components"] = []) {
    const body = componentMessage(cards, [`-# Предпросмотр · ${name}`, lead].filter(Boolean).join("\n"), actions);
    body.flags |= MessageFlags.SuppressNotifications;
    body.allowed_mentions = { parse: [], users: [], roles: [] };
    const components = body.components.flatMap((part) => part.type === ComponentType.Container ? part.components : [part]);
    for (const row of components) {
      if (row.type !== ComponentType.ActionRow) continue;
      for (const [index, control] of row.components.entries()) {
        if (control.type !== ComponentType.Button && control.type !== ComponentType.StringSelect) {
          throw new Error("Неизвестный интерактивный компонент в предпросмотре");
        }
        control.disabled = true;
        if ("custom_id" in control) control.custom_id = `preview:${index}`;
      }
    }
    messages.push({ name, body });
  }

  add("Кадровый состав и занятость", [
    ...buildStaffEmbeds({ positions: [
      { id: "1", name: "Председатель", sortOrder: 1, displayOptions: {}, members: [] },
      { id: "2", name: "Судья", sortOrder: 2, displayOptions: {}, members: [member] },
      { id: "3", name: "Секретарь суда", sortOrder: 3, displayOptions: {}, members: [] },
    ] }),
    buildWorkloadEmbed([{ ...member, positionName: "Судья", positionOrder: 1,
      cases: [{ caseId: "42", label: title, url, statusName, isOverdue: false }] }]),
  ]);
  add("Карточка и выбор обращения", [
    buildCaseEmbed({ id: "42", serverId: "preview", title, url, statusName, statusColor: "5865F2",
      assignees: [{ ...member, role: "JUDGE" }], embedChannelId: null, embedMessageId: null, cardSuppressed: false }),
    picker.container,
  ], "", picker.components.map((row) => row.toJSON()));
  add("Поступление обращения", [
    buildNotificationEmbed(notification("CASE_CREATED"), { authorName: "Алекс Морган", postedAt: date }),
  ], leadLineFor(notification("CASE_CREATED")) ?? "");
  add("Первое назначение", [buildNotificationEmbed(assignment), buildCaseInfoEmbed(judge)],
    `<@${botId}> — ${leadLineFor(assignment)}`);
  add("Переназначение", [buildReassignmentEmbed(assignment)], reassignmentLine(assignment) ?? "");
  add("Коллегиальное рассмотрение", [
    buildNotificationEmbed(notification("COLLEGIAL_JUDGE_ASSIGNED", actor)),
    buildCaseInfoEmbed({ ...judge, isCollegial: true, panelJudges: [{ discordUserId: "", displayName: "Джон Смит" }],
      secretaries: [{ discordUserId: "", displayName: "Кейт Джонс" }] }),
  ]);
  add("Заседание и отмена", [buildHearingAnnouncementEmbed(hearing), buildHearingCancelledEmbed(hearing)]);
  add("Подтверждение решения", [buildApprovalEmbed(approval)]);
  add("Варианты решения", [
    buildApprovalEmbed({ ...approval, inThread: true, decision: { ...decision, approved: true } }),
    buildApprovalEmbed({ ...approval, inThread: true, decision: { ...decision, approved: false } }),
    buildApprovalEmbed({ ...approval, inThread: true, cancelled: true }),
  ]);
  add("Заявки", [buildRehabilitationPostEmbed(submission), buildParolePostEmbed({ ...submission, articles: "ст. 12.1" })]);
  add("Ответ на форму", buildFormResponseEmbeds({
    formTitle: "Тестовая форма", authorDiscordId: botId, authorName: member.displayName,
    authorUserName: "Justice", authorAvatarUrl: null, createdAt: date, url,
    answers: [{ label: "Имя и фамилия", text: "Алекс Морган" },
      { label: "Приложение", text: "", imageUrl: "https://cdn.discordapp.com/embed/avatars/0.png" }],
  }));
  for (const event of [
    notification("CASE_MESSAGE"), notification("CASE_STALE", { idleHours: 24 }),
    notification("DEADLINE_SOON", { dueAt: new Date(Date.now() + 60 * 60_000).toISOString() }),
    notification("DEADLINE_OVERDUE", { dueAt: new Date(Date.now() - 135 * 60_000).toISOString() }),
    notification("PARSER_ERROR", { caseTitle: "Тестовый источник", caseUrl: null, error: "Тестовая ошибка соединения" }),
    notification("PARSER_RECOVERED", { caseTitle: "Тестовый источник", caseUrl: null }),
  ]) {
    add(leadLineFor(event) ?? event.eventType, [buildNotificationEmbed(event)]);
  }
  return messages;
}

async function main() {
  config({ quiet: true });
  const sending = process.argv.includes("--send");
  const messages = previews(process.env.DISCORD_CLIENT_ID || "111111111111111111");
  const count = messages.reduce((sum, { body }) =>
    sum + body.components.filter((part) => part.type === ComponentType.Container).length, 0);
  console.log(`Карточек: ${count}. Сообщений: ${messages.length}. Канал: ${channelId}.`);
  if (!sending) {
    console.log("Без отправки. Для публикации выполните npm run discord:preview -- --send");
    return;
  }
  if (!process.env.DISCORD_BOT_TOKEN || !process.env.DISCORD_CLIENT_ID) {
    throw new Error("Укажите DISCORD_BOT_TOKEN и DISCORD_CLIENT_ID в .env");
  }
  const rest = new REST({ retries: 0 }).setToken(process.env.DISCORD_BOT_TOKEN);
  for (const { name, body } of messages) {
    const sent = await rest.post(Routes.channelMessages(channelId), { body }) as APIMessage;
    console.log(`${name} — ${sent.id}`);
  }
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exitCode = 1;
});
