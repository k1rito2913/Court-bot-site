import { strict as assert } from "node:assert";
import { beforeEach, describe, it } from "node:test";
import { DocumentClassifier, DEFAULT_DOCUMENT_TYPES } from "../src/classifier";
import { IngestionService } from "../src/services/ingestion.service";
import { DeadlineService } from "../src/services/deadline.service";
import type { ForumPost, ForumThreadSummary } from "../src/ports";
import {
  FakeCaseRepository,
  FakeDeadlineRepository,
  FakeEventRepository,
  FakeMemberDirectory,
  FakeMessageRepository,
  FakeOutbox,
  silentLogger,
} from "./fakes";

const classifier = new DocumentClassifier(
  DEFAULT_DOCUMENT_TYPES.map((t) => ({ ...t, id: `type-${t.key}` })),
);

const thread = (over: Partial<ForumThreadSummary> = {}): ForumThreadSummary => ({
  externalId: "3420388",
  url: "https://forum.gta5rp.com/threads/iskovoye-zayavleniye-nofc343.3420388/",
  title: "Исковое заявление №FC343",
  prefix: null,
  prefixId: null,
  authorName: "Evan_Laurent",
  createdAt: new Date("2026-08-28T19:38:24Z"),
  lastActivityAt: new Date("2026-08-28T19:38:24Z"),
  lastPosterName: "Evan_Laurent",
  repliesCount: 0,
  viewsCount: 1,
  isSticky: false,
  isLocked: false,
  isAnnouncement: false,
  ...over,
});

const post = (over: Partial<ForumPost> = {}): ForumPost => ({
  externalId: "9967551",
  url: "https://forum.gta5rp.com/threads/x.3420388/post-9967551",
  authorName: "Evan_Laurent",
  authorExternalId: "743159",
  postedAt: new Date("2026-08-28T19:38:24Z"),
  content: "Исковое заявление в Федеральный суд штата Сан-Андреас",
  attachments: [],
  postNumber: 1,
  isFirstPost: true,
  ...over,
});

const judge = {
  memberId: "member-judge",
  role: "JUDGE" as const,
  displayName: "hurt_krilov",
  forumUsername: "hurt_krilov",
};

function build(
  options: {
    addToCases?: boolean;
    skipSticky?: boolean;
    notifyEnabled?: boolean;
    notifyChannelId?: string | null;
    forumChannelId?: string | null;
  } = {},
) {
  const cases = new FakeCaseRepository();
  const messages = new FakeMessageRepository();
  const events = new FakeEventRepository();
  const deadlines = new FakeDeadlineRepository();
  const outbox = new FakeOutbox();
  const clock = { now: () => new Date("2026-09-06T12:00:00Z") };

  const service = new IngestionService(
    {
      cases,
      messages,
      events,
      deadlines,
      outbox,
      members: new FakeMemberDirectory([judge]),
      classifier,
      clock,
      logger: silentLogger,
    },
    {
      serverId: "srv-1",
      parserConfigId: "pc-1",
      deadlineHours: 72,
      defaultStatusId: "status-new",
      skipSticky: options.skipSticky ?? true,
      addToCases: options.addToCases ?? true,
      sectionName: "Федеральный суд",
      notifyEnabled: options.notifyEnabled ?? true,
      notifyChannelId: options.notifyChannelId ?? null,
      forumChannelId: options.forumChannelId ?? null,
      notifyMentions: [],
    },
  );

  return { cases, messages, events, deadlines, outbox, clock, service };
}

describe("IngestionService — раздел «Не добавлять в обращения» и темы «Важно»", () => {
  it("тема раздела юр. реабилитаций заводится, но не публикуется в «Обращениях»; уведомление есть", async () => {
    const ctx = build({ addToCases: false });
    const created: { listedAsCase?: boolean }[] = [];
    const original = ctx.cases.createIfAbsent.bind(ctx.cases);
    ctx.cases.createIfAbsent = async (input) => {
      created.push(input);
      return original(input);
    };
    const summary = await ctx.service.ingestThreads([thread({ title: "Юридическая реабилитация №1" })]);
    assert.equal(summary.topicsNew, 1);
    assert.equal(created[0]?.listedAsCase, false);
    const notice = ctx.outbox.byType("CASE_CREATED");
    assert.equal(notice.length, 1);
    assert.equal(notice[0]?.payload.listedAsCase, false);
  });

  it("обычный раздел публикует темы в «Обращениях» с названием раздела в уведомлении", async () => {
    const ctx = build();
    await ctx.service.ingestThreads([thread()]);
    const notice = ctx.outbox.byType("CASE_CREATED")[0];
    assert.equal(notice?.payload.listedAsCase, true);
    assert.equal(notice?.payload.sectionName, "Федеральный суд");
  });

  it("служебная тема раздела (форма подачи) сохраняется, но не попадает в «Обращения» и не уведомляет", async () => {
    const ctx = build({ skipSticky: false });
    const created: { listedAsCase?: boolean }[] = [];
    const original = ctx.cases.createIfAbsent.bind(ctx.cases);
    ctx.cases.createIfAbsent = async (input) => {
      created.push(input);
      return original(input);
    };
    const announcement = thread({
      externalId: "3418239",
      title: "ФОРМА ПОДАЧИ ИСКОВЫХ ЗАЯВЛЕНИЙ И ПЕРЕДАЧИ ОБВИНИТЕЛЬНЫХ ЗАКЛЮЧЕНИЙ",
      prefix: "Важно",
      isSticky: true,
      isLocked: true,
      isAnnouncement: true,
    });
    const summary = await ctx.service.ingestThreads([announcement]);

    assert.equal(ctx.cases.byExternalId.size, 1);
    assert.equal(created[0]?.listedAsCase, false);
    assert.equal(summary.topicsFound, 1);
    assert.equal(summary.topicsNew, 0);
    assert.equal(ctx.outbox.byType("CASE_CREATED").length, 0);
    assert.equal(ctx.events.rows.size, 0);

    await ctx.service.ingestThreads([announcement]);
    assert.equal(ctx.outbox.byType("CASE_CREATED").length, 0);
  });

  it("служебная тема, заведённая раньше как обращение, убирается из «Обращений», сроки по ней снимаются", async () => {
    const ctx = build({ skipSticky: false });
    await ctx.service.ingestThreads([thread({ externalId: "3418239", isSticky: true, prefix: "Важно" })]);
    const record = await ctx.cases.findByExternalId("srv-1", "3418239");
    assert.ok(record);
    await ctx.service.ingestPosts(record, [post({ externalId: "1", content: "Исковое заявление" })]);
    assert.equal((await ctx.deadlines.listOpenByCase(record.id)).length, 1);

    await ctx.service.ingestThreads([
      thread({ externalId: "3418239", isSticky: true, isLocked: true, prefix: "Важно", isAnnouncement: true }),
    ]);

    assert.ok(ctx.cases.updates.some((u) => u.caseId === record.id && u.patch.listedAsCase === false));
    assert.equal((await ctx.deadlines.listOpenByCase(record.id)).length, 0);
    assert.equal(ctx.outbox.byType("CASE_CREATED").length, 1);
  });

  it("закреплённая тема «Важно» парсится, когда раздел не пропускает закреплённые", async () => {
    const ctx = build({ skipSticky: false });
    const summary = await ctx.service.ingestThreads([thread({ isSticky: true, prefix: "Важно" })]);
    assert.equal(summary.topicsNew, 1);
  });
});

describe("IngestionService — обнаружение обращений", () => {
  let ctx: ReturnType<typeof build>;
  beforeEach(() => {
    ctx = build();
  });

  it("создаёт иск и ставит уведомление в outbox", async () => {
    const summary = await ctx.service.ingestThreads([thread()]);
    assert.equal(summary.topicsNew, 1);
    assert.equal(summary.topicsSkipped, 0);
    assert.equal(ctx.outbox.byType("CASE_CREATED").length, 1);
  });

  it("повторный прогон не создаёт дубликат иска и не шлёт второе уведомление", async () => {
    await ctx.service.ingestThreads([thread()]);
    const second = await ctx.service.ingestThreads([thread()]);

    assert.equal(second.topicsNew, 0);
    assert.equal(second.topicsSkipped, 1);
    assert.equal(ctx.cases.byExternalId.size, 1);
    assert.equal(ctx.outbox.byType("CASE_CREATED").length, 1);
  });

  it("дедупликация идёт по ID темы, а не по заголовку", async () => {
    await ctx.service.ingestThreads([thread()]);
    await ctx.service.ingestThreads([thread({ title: "Исковое заявление №FC343 (правка)" })]);
    assert.equal(ctx.cases.byExternalId.size, 1);
  });

  it("разные темы с одинаковым заголовком остаются разными исками", async () => {
    await ctx.service.ingestThreads([thread(), thread({ externalId: "3420389", url: "https://f/t.3420389/" })]);
    assert.equal(ctx.cases.byExternalId.size, 2);
  });

  it("пропускает закреплённые темы — это правила раздела, а не обращения", async () => {
    const summary = await ctx.service.ingestThreads([thread({ isSticky: true })]);
    assert.equal(summary.topicsFound, 0);
    assert.equal(ctx.cases.byExternalId.size, 0);
  });

  it("уведомление несёт только название темы, ссылку, раздел и отметку «обращение или нет»", async () => {
    await ctx.service.ingestThreads([thread()]);
    const notification = ctx.outbox.byType("CASE_CREATED")[0];

    assert.equal(notification?.payload.caseTitle, "Исковое заявление №FC343");
    assert.equal(notification?.payload.caseUrl, thread().url);
    assert.equal(notification?.payload.sectionName, "Федеральный суд");

    assert.deepEqual(Object.keys(notification?.payload ?? {}).sort(), [
      "caseId",
      "caseTitle",
      "caseUrl",
      "listedAsCase",
      "overrideMentions",
      "sectionName",
    ]);
  });
});

describe("IngestionService — куда раздел сообщает о новой теме", () => {
  it("свой канал раздела идёт в уведомление вместо общего", async () => {
    const ctx = build({ notifyChannelId: "123456789012345678" });
    await ctx.service.ingestThreads([thread()]);
    const notices = ctx.outbox.byType("CASE_CREATED");
    assert.equal(notices.length, 1);
    assert.equal(notices[0]?.payload.overrideChannelId, "123456789012345678");
    assert.equal(notices[0]?.payload.overrideChannelKind, "TEXT");
  });

  it("форум-канал раздела получает отдельную публикацию", async () => {
    const ctx = build({ forumChannelId: "223456789012345678" });
    await ctx.service.ingestThreads([thread()]);
    const notices = ctx.outbox.byType("CASE_CREATED");
    assert.equal(notices.length, 2);
    const forum = notices.find((n) => n.payload.overrideChannelKind === "FORUM");
    assert.equal(forum?.payload.overrideChannelId, "223456789012345678");
    assert.notEqual(forum?.dedupeKey, notices.find((n) => n !== forum)?.dedupeKey);
  });

  it("без сообщений в канал остаётся только публикация в форуме", async () => {
    const ctx = build({ notifyEnabled: false, forumChannelId: "223456789012345678" });
    await ctx.service.ingestThreads([thread()]);
    const notices = ctx.outbox.byType("CASE_CREATED");
    assert.equal(notices.length, 1);
    assert.equal(notices[0]?.payload.overrideChannelKind, "FORUM");
  });

  it("вебхук вместо канала: уходит с текстом раздела и без ролей бота", async () => {
    const ctx = build({});
    Object.assign((ctx.service as unknown as { config: Record<string, unknown> }).config, {
      notifyWebhookUrl: "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz",
      notifyText: "<@&111111111111111111> — поступило новое обращение",
      forumWebhookUrl: "https://discord.com/api/webhooks/223456789012345678/abcdefghijklmnopqrstuvwxyz",
    });
    await ctx.service.ingestThreads([thread()]);
    const [channel, forum] = ctx.outbox.byType("CASE_CREATED");
    assert.match(String(channel?.payload.overrideWebhookUrl), /123456789012345678/);
    assert.equal(channel?.payload.contentText, "<@&111111111111111111> — поступило новое обращение");
    assert.deepEqual(channel?.payload.overrideMentions, []);
    assert.equal(forum?.payload.overrideWebhookForum, true);
    assert.equal(forum?.payload.overrideChannelKind, undefined);
  });

  it("всё выключено — тема заводится без уведомлений", async () => {
    const ctx = build({ notifyEnabled: false });
    const summary = await ctx.service.ingestThreads([thread()]);
    assert.equal(summary.topicsNew, 1);
    assert.equal(ctx.outbox.byType("CASE_CREATED").length, 0);
  });
});

describe("IngestionService — сообщения и дедлайны", () => {
  let ctx: ReturnType<typeof build>;
  beforeEach(async () => {
    ctx = build();
    await ctx.service.ingestThreads([thread()]);
  });

  const currentCase = () => [...ctx.cases.byExternalId.values()][0]!;

  it("сохраняет новое сообщение и не обрабатывает его повторно", async () => {
    const first = await ctx.service.ingestPosts(currentCase(), [post()]);
    const second = await ctx.service.ingestPosts(currentCase(), [post()]);

    assert.equal(first.messagesNew, 1);
    assert.equal(second.messagesNew, 0);
    assert.equal(ctx.messages.rows.size, 1);
  });

  it("открывает 72-часовой срок от даты сообщения, а не от даты создания обращения", async () => {
    ctx.cases.assignees.set(currentCase().id, [judge]);
    const postedAt = new Date("2026-09-01T10:00:00Z");

    const summary = await ctx.service.ingestPosts(currentCase(), [
      post({ externalId: "1", postedAt, content: "Направляю ходатайство о переносе заседания" }),
    ]);

    assert.equal(summary.deadlinesOpened, 1);
    const deadline = [...ctx.deadlines.rows.values()][0]!;
    assert.equal(deadline.startedAt.toISOString(), postedAt.toISOString());
    assert.equal(deadline.dueAt.toISOString(), "2026-09-04T10:00:00.000Z");
    assert.equal(deadline.responsibleMemberId, judge.memberId);
    assert.equal(ctx.cases.updates.at(-1)?.patch.lastJudgeReplyAt, undefined);
  });

  it("повторный прогон не создаёт второй дедлайн для того же события", async () => {
    ctx.cases.assignees.set(currentCase().id, [judge]);
    const p = post({ externalId: "1", content: "Ходатайство о переносе" });

    await ctx.service.ingestPosts(currentCase(), [p]);
    await ctx.service.ingestPosts(currentCase(), [p]);

    assert.equal(ctx.deadlines.rows.size, 1);
  });

  it("закрывает дедлайн постановлением судьи, опубликованным картинкой", async () => {
    ctx.cases.assignees.set(currentCase().id, [judge]);

    await ctx.service.ingestPosts(currentCase(), [
      post({ externalId: "1", postedAt: new Date("2026-09-01T10:00:00Z"), content: "Ходатайство" }),
    ]);
    assert.equal([...ctx.deadlines.rows.values()][0]?.state, "PENDING");

    const closing = await ctx.service.ingestPosts(currentCase(), [
      post({
        externalId: "2",
        authorName: "hurt_krilov",
        postedAt: new Date("2026-09-02T09:00:00Z"),
        content: "",
        attachments: [{ name: "Принятие к производству.png", url: null }],
        isFirstPost: false,
      }),
    ]);

    assert.equal(closing.deadlinesClosed, 1);
    assert.equal([...ctx.deadlines.rows.values()][0]?.state, "COMPLETED");
  });

  it("сообщение судьи не открывает дедлайн на самого судью", async () => {
    ctx.cases.assignees.set(currentCase().id, [judge]);
    const summary = await ctx.service.ingestPosts(currentCase(), [
      post({ externalId: "1", authorName: "hurt_krilov", content: "Ходатайство рассмотрено", isFirstPost: false }),
    ]);
    assert.equal(summary.deadlinesOpened, 0);
  });

  it("нераспознанный документ сохраняется как other, а не теряется", async () => {
    await ctx.service.ingestPosts(currentCase(), [
      post({ externalId: "1", content: "Доброго времени суток", isFirstPost: false }),
    ]);
    const stored = [...ctx.messages.rows.values()][0];
    assert.equal(stored?.documentTypeKey, "other");
  });

  it("двигает курсор последнего обработанного сообщения", async () => {
    await ctx.service.ingestPosts(currentCase(), [post({ externalId: "10" }), post({ externalId: "11" })]);
    const lastUpdate = ctx.cases.updates.at(-1);
    assert.equal(lastUpdate?.patch.lastSeenMessageExternalId, "11");
  });

  it("учитывает обычный ответ назначенного судьи независимо от регистра ника", async () => {
    ctx.cases.assignees.set(currentCase().id, [judge]);
    const postedAt = new Date("2026-09-02T09:00:00Z");

    await ctx.service.ingestPosts(currentCase(), [
      post({ externalId: "judge-ordinary", authorName: "HURT_KRILOV", postedAt, content: "Ordinary message", isFirstPost: false }),
    ]);

    const update = ctx.cases.updates.at(-1)?.patch;
    assert.deepEqual(update?.lastJudgeReplyAt, postedAt);
    assert.equal(update?.lastPartyMessageAt, undefined);
    assert.equal(ctx.events.inputs.find((event) => event.type === "MESSAGE_ADDED")?.payload.isCourtSide, true);
  });

  it("постановление секретаря закрывает срок, но не сбрасывает простой судьи", async () => {
    const secretary = {
      memberId: "member-secretary",
      role: "SECRETARY" as const,
      displayName: "court_secretary",
      forumUsername: "court_secretary",
    };
    ctx.cases.assignees.set(currentCase().id, [judge, secretary]);
    await ctx.service.ingestPosts(currentCase(), [
      post({ externalId: "party-motion", content: "Ходатайство о переносе заседания", isFirstPost: false }),
    ]);

    const secretaryPostAt = new Date("2026-09-03T09:00:00Z");
    const summary = await ctx.service.ingestPosts(currentCase(), [
      post({
        externalId: "secretary-order",
        authorName: "COURT_SECRETARY",
        postedAt: secretaryPostAt,
        content: "",
        attachments: [{ name: "Принятие к производству.png", url: null }],
        isFirstPost: false,
      }),
    ]);

    assert.equal(summary.deadlinesClosed, 1);
    assert.equal([...ctx.deadlines.rows.values()][0]?.state, "COMPLETED");
    const update = ctx.cases.updates.at(-1)?.patch;
    assert.equal(update?.lastJudgeReplyAt, undefined);
    assert.equal(update?.lastPartyMessageAt, undefined);
    assert.equal(ctx.events.inputs.filter((event) => event.type === "MESSAGE_ADDED").at(-1)?.payload.isCourtSide, true);
  });
});

const caseContext = {
  serverId: "srv-1",
  title: "Исковое заявление №FC343",
  url: "https://forum.example.com/threads/343/",
  assigneeDiscordId: "111111111111111111",
};

describe("DeadlineService — эскалация просрочки", () => {
  it("не отправляет DEADLINE_SOON после срока, сохраняет просрочку и эскалацию", async () => {
    const deadlines = new FakeDeadlineRepository();
    const outbox = new FakeOutbox();
    let now = new Date("2026-09-01T10:00:00Z");

    await deadlines.createIfAbsent({
      serverId: "srv-1",
      caseId: "case-1",
      triggerEventId: "evt-1",
      responsibleMemberId: "member-judge",
      expectedAction: "ANSWER_MOTION",
      startedAt: new Date("2026-08-29T10:00:00Z"),
      dueAt: new Date("2026-09-01T10:00:00Z"),
    });

    const service = new DeadlineService(
      { deadlines, outbox, clock: { now: () => now }, logger: silentLogger },
      { warningHours: 12, escalationHours: 24, batchSize: 100 },
    );

    const first = await service.sweep(async () => caseContext);
    assert.equal(first.overdue, 1);
    assert.equal(outbox.byType("DEADLINE_OVERDUE").length, 1);
    assert.equal(outbox.byType("DEADLINE_SOON").length, 0);

    now = new Date("2026-09-01T10:01:00Z");
    const second = await service.sweep(async () => caseContext);
    assert.equal(second.overdue + second.warned + second.escalated, 0);
    assert.equal(outbox.sent.length, 1);

    now = new Date("2026-09-02T11:00:00Z");
    const third = await service.sweep(async () => caseContext);
    assert.equal(third.escalated, 1);
    assert.equal(outbox.sent.length, 2);
    await service.sweep(async () => caseContext);
    assert.equal(outbox.sent.length, 2);
  });

  it("предупреждает один раз на пороге окна, с датой срока и данными дела", async () => {
    const deadlines = new FakeDeadlineRepository();
    const outbox = new FakeOutbox();
    let now = new Date("2026-08-31T21:59:59Z");

    await deadlines.createIfAbsent({
      serverId: "srv-1",
      caseId: "case-1",
      triggerEventId: "evt-1",
      responsibleMemberId: "member-judge",
      expectedAction: "REVIEW_CLAIM",
      startedAt: new Date("2026-08-29T10:00:00Z"),
      dueAt: new Date("2026-09-01T10:00:00Z"),
    });

    const service = new DeadlineService(
      { deadlines, outbox, clock: { now: () => now }, logger: silentLogger },
      { warningHours: 12, escalationHours: 24, batchSize: 100 },
    );

    const beforeWindow = await service.sweep(async () => caseContext);
    assert.equal(beforeWindow.warned, 0);
    assert.equal(outbox.byType("DEADLINE_SOON").length, 0);

    now = new Date("2026-08-31T22:00:00Z");
    const result = await service.sweep(async () => caseContext);
    assert.equal(result.warned, 1);
    const soon = outbox.byType("DEADLINE_SOON");
    assert.equal(soon.length, 1);
    assert.equal(soon[0]?.payload.dueAt, "2026-09-01T10:00:00.000Z");
    assert.equal(soon[0]?.payload.caseId, "case-1");
    assert.equal(soon[0]?.payload.caseTitle, caseContext.title);
    assert.equal(soon[0]?.payload.caseUrl, caseContext.url);
    assert.equal(soon[0]?.payload.assigneeDiscordId, caseContext.assigneeDiscordId);
    assert.equal(soon[0]?.payload.deadlineId, [...deadlines.rows.values()][0]?.id);

    now = new Date("2026-08-31T22:01:00Z");
    const repeated = await service.sweep(async () => caseContext);
    assert.equal(repeated.warned, 0);
    assert.equal(outbox.byType("DEADLINE_SOON").length, 1);

    now = new Date("2026-09-01T10:00:00Z");
    assert.equal((await service.sweep(async () => caseContext)).overdue, 1);
    assert.equal(outbox.byType("DEADLINE_OVERDUE").length, 1);
    assert.equal(outbox.byType("DEADLINE_SOON").length, 1);
  });
});
