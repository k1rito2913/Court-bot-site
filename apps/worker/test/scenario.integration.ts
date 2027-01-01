import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
  DocumentClassifier,
  DEFAULT_DOCUMENT_TYPES,
  DeadlineService,
  IngestionService,
  type CaseRecord,
} from "@court/core";
import { XenForoAdapter, type HttpClient } from "@court/parser";
import { STAFF_BOARD_TITLE, buildStaffEmbed } from "@court/notifications";
import {
  DbLockService,
  PrismaCaseCardRepository,
  PrismaCaseRepository,
  PrismaDeadlineRepository,
  PrismaEventRepository,
  PrismaMemberDirectory,
  PrismaMessageRepository,
  PrismaNotificationRepository,
  PrismaParserRunRepository,
  disconnectPrisma,
  getPrisma,
} from "@court/db";

// Интеграционный тест.
const DATABASE_URL = process.env.TEST_DATABASE_URL;

const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as import("@court/shared").Logger;

const fixture = (name: string): string =>
  readFileSync(join(__dirname, "..", "..", "..", "packages", "parser", "test", "fixtures", name), "utf8");

describe("Сквозной сценарий", { skip: !DATABASE_URL }, () => {
  let prisma: ReturnType<typeof getPrisma>;
  let serverId = "";
  let otherServerId = "";
  let statusId = "";
  let positionId = "";
  let memberId = "";
  let caseRecord: CaseRecord;

  const adapter = new XenForoAdapter({} as HttpClient, { baseUrl: "https://forum.gta5rp.com" });
  const classifier = new DocumentClassifier(
    DEFAULT_DOCUMENT_TYPES.map((t) => ({ ...t, id: null })),
  );

  const makeIngestion = (targetServerId: string, parserConfigId: string, defaultStatusId: string) =>
    new IngestionService(
      {
        cases: new PrismaCaseRepository(prisma),
        messages: new PrismaMessageRepository(prisma),
        events: new PrismaEventRepository(prisma),
        deadlines: new PrismaDeadlineRepository(prisma),
        outbox: new PrismaNotificationRepository(prisma),
        members: new PrismaMemberDirectory(prisma),
        classifier,
        clock: { now: () => new Date() },
        logger: silentLogger,
      },
      {
        serverId: targetServerId,
        parserConfigId,
        deadlineHours: 72,
        defaultStatusId,
        skipSticky: true,
      addToCases: true,
        sectionName: "Федеральный суд",
        notifyEnabled: true,
        notifyChannelId: null,
        forumChannelId: null,
        notifyMentions: [],
      },
    );

  let parserConfigId = "";
  let otherParserConfigId = "";

  before(async () => {
    prisma = getPrisma(DATABASE_URL!);

    await prisma.$executeRawUnsafe(
      'TRUNCATE "servers", "users", "job_locks", "document_types" RESTART IDENTITY CASCADE',
    );

    for (const type of [...DEFAULT_DOCUMENT_TYPES, { key: "other", name: "Иной", priority: 1000, patterns: [], startsDeadline: false, closesDeadline: false }]) {
      await prisma.documentType.create({
        data: {
          serverId: null,
          key: type.key,
          name: type.name,
          priority: type.priority,
          patterns: type.patterns as never,
          startsDeadline: type.startsDeadline,
          closesDeadline: type.closesDeadline,
          isSystem: true,
        },
      });
    }
  });

  after(async () => {
    await disconnectPrisma();
  });

  it("2. создаёт окружение Discord-сервера", async () => {
    const server = await prisma.server.create({
      data: { discordGuildId: "111111111111111111", name: "Федеральный суд" },
    });
    serverId = server.id;

    const other = await prisma.server.create({
      data: { discordGuildId: "222222222222222222", name: "Другой сервер" },
    });
    otherServerId = other.id;

    assert.equal(server.defaultDeadlineHours, 72, "по умолчанию 72 часа");
  });

  it("3. создаёт группу состава", async () => {
    const position = await prisma.position.create({
      data: { serverId, name: "Судья Верховного суда", sortOrder: 10 },
    });
    positionId = position.id;
    assert.ok(positionId);
  });

  it("4. добавляет Discord-пользователя в состав", async () => {
    const user = await prisma.user.create({
      data: { discordUserId: "743159000000000000", username: "hurt_krilov" },
    });

    const member = await prisma.serverMember.create({
      data: { serverId, userId: user.id, displayName: "Судья Крылов", forumUsername: "hurt_krilov" },
    });
    memberId = member.id;

    await prisma.positionMember.create({ data: { positionId, memberId } });

    await prisma.serverMember.create({ data: { serverId: otherServerId, userId: user.id } });

    const count = await prisma.serverMember.count({ where: { userId: user.id } });
    assert.equal(count, 2);
  });

  it("5. отображает состав в карточке Components V2", async () => {
    const positions = await prisma.position.findMany({
      where: { serverId },
      include: { members: { include: { member: { include: { user: true } } } } },
    });

    const embed = buildStaffEmbed({
      positions: positions.map((p) => ({
        id: p.id,
        name: p.name,
        sortOrder: p.sortOrder,
        displayOptions: {},
        members: p.members.map((pm) => ({
          memberId: pm.memberId,
          discordUserId: pm.member.user.discordUserId,
          displayName: pm.member.displayName,
        })),
      })),
    }).toJSON();

    const text = embed.components.map((part) => "content" in part ? part.content : "").join("\n");
    assert.equal(text.split("\n")[0]?.replace(/^#+ /, ""), STAFF_BOARD_TITLE.trim(), "заголовок не зависит от имени сервера");
    assert.equal(STAFF_BOARD_TITLE.trim(), "Кадровый состав");
    assert.match(text, /Судья Верховного суда/);
    assert.match(text, /<@743159000000000000>/);
  });

  it("6. создаёт статус иска", async () => {
    const status = await prisma.caseStatus.create({
      data: { serverId, name: "Новое обращение", color: "5865F2", isDefault: true },
    });
    statusId = status.id;

    await prisma.caseStatus.create({
      data: { serverId: otherServerId, name: "Новое обращение", isDefault: true },
    });

    const total = await prisma.caseStatus.count({ where: { name: "Новое обращение" } });
    assert.equal(total, 2);
  });

  it("7. создаёт иски из реальной разметки форума", async () => {
    const config = await prisma.parserConfig.create({
      data: {
        serverId,
        name: "Федеральный суд",
        baseUrl: "https://forum.gta5rp.com",
        sectionUrl: "https://forum.gta5rp.com/forums/federal-nyi-sud.1999/",
        isEnabled: true,
      },
    });
    parserConfigId = config.id;

    const other = await prisma.parserConfig.create({
      data: {
        serverId: otherServerId,
        name: "Другой раздел",
        baseUrl: "https://forum.gta5rp.com",
        sectionUrl: "https://forum.gta5rp.com/forums/other.2000/",
        isEnabled: true,
      },
    });
    otherParserConfigId = other.id;

    const { threads } = adapter.parseListing(fixture("forum-section.html"));
    const summary = await makeIngestion(serverId, parserConfigId, statusId).ingestThreads(threads);

    assert.equal(summary.topicsNew, 5);
    assert.equal(summary.topicsSkipped, 0);

    const stored = await prisma.case.findMany({
      where: { serverId },
      select: { externalId: true },
    });
    assert.equal(new Set(stored.map((c) => c.externalId)).size, 5, "каждая тема заведена один раз");
  });

  it("8. повторный прогон не создаёт дубликатов", async () => {
    const { threads } = adapter.parseListing(fixture("forum-section.html"));
    const summary = await makeIngestion(serverId, parserConfigId, statusId).ingestThreads(threads);

    assert.equal(summary.topicsNew, 0);
    assert.equal(summary.topicsSkipped, 5);

    assert.equal(await prisma.case.count({ where: { serverId } }), 5);
    assert.equal(
      await prisma.notification.count({ where: { serverId, eventType: "CASE_CREATED" } }),
      5,
      "второе уведомление о тех же исках не ставится",
    );
  });

  it("8a. одновременные воркеры создают ровно один иск", async () => {
    const thread = {
      externalId: "9999999",
      url: "https://forum.gta5rp.com/threads/race.9999999/",
      title: "Исковое заявление №FC999",
      prefix: null,
      prefixId: null,
      authorName: "racer",
      createdAt: new Date(),
      lastActivityAt: new Date(),
      lastPosterName: "racer",
      repliesCount: 0,
      viewsCount: 0,
      isSticky: false,
      isLocked: false,
      isAnnouncement: false,
    };

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        makeIngestion(serverId, parserConfigId, statusId).ingestThreads([thread]),
      ),
    );

    const created = results.reduce((sum, r) => sum + r.topicsNew, 0);
    assert.equal(created, 1, "гонку разрешает уникальный индекс БД, а не проверка в коде");
    assert.equal(await prisma.case.count({ where: { serverId, externalId: "9999999" } }), 1);
  });

  it("9. назначает судью на иск", async () => {
    const found = await new PrismaCaseRepository(prisma).findByExternalId(serverId, "3420388");
    assert.ok(found);
    caseRecord = found;

    await prisma.caseAssignment.create({ data: { caseId: caseRecord.id, memberId, role: "JUDGE" } });

    const assignees = await new PrismaCaseRepository(prisma).listActiveAssignees(caseRecord.id);
    assert.equal(assignees.length, 1);
    assert.equal(assignees[0]?.forumUsername, "hurt_krilov");
  });

  it("10-12. новое сообщение обновляет иск и открывает 72-часовой срок", async () => {
    const postedAt = new Date("2026-09-01T10:00:00Z");

    const summary = await makeIngestion(serverId, parserConfigId, statusId).ingestPosts(caseRecord, [
      {
        externalId: "9968244",
        url: "https://forum.gta5rp.com/threads/x.3420388/post-9968244",
        authorName: "Evan_Laurent",
        authorExternalId: "743159",
        postedAt,
        content: "Направляю настоящее ходатайство о переносе заседания",
        attachments: [],
        postNumber: 2,
        isFirstPost: false,
      },
    ]);

    assert.equal(summary.messagesNew, 1);
    assert.equal(summary.deadlinesOpened, 1);

    const stored = await prisma.case.findUniqueOrThrow({ where: { id: caseRecord.id } });
    assert.equal(stored.processingState, "UPDATED");
    assert.equal(stored.lastSeenMessageExternalId, "9968244");
    assert.equal(stored.lastPartyMessageAt?.toISOString(), postedAt.toISOString());

    const deadline = await prisma.deadline.findFirstOrThrow({ where: { caseId: caseRecord.id } });
    assert.equal(
      deadline.dueAt.toISOString(),
      "2026-09-04T10:00:00.000Z",
      "отсчёт от события, а не от даты создания иска",
    );
    assert.equal(deadline.responsibleMemberId, memberId);
  });

  it("13. просрочка фиксируется один раз и не спамит", async () => {
    let now = new Date("2026-09-05T10:00:00Z");

    const service = new DeadlineService(
      {
        deadlines: new PrismaDeadlineRepository(prisma),
        outbox: new PrismaNotificationRepository(prisma),
        clock: { now: () => now },
        logger: silentLogger,
      },
      { warningHours: 12, escalationHours: 24, batchSize: 100 },
    );

    const cards = new PrismaCaseCardRepository(prisma);

    const resolve = async (caseId: string) => {
      const card = await cards.getCard(caseId);
      if (!card) throw new Error(`Обращение ${caseId} не найдено`);

      const judge = card.assignees.find((a) => a.role === "JUDGE") ?? null;
      return {
        serverId: card.serverId,
        title: card.title,
        url: card.url,
        assigneeDiscordId: judge?.discordUserId ?? null,
      };
    };

    const first = await service.sweep(resolve);
    assert.equal(first.escalated + first.overdue, 1);

    now = new Date("2026-09-05T10:01:00Z");
    const second = await service.sweep(resolve);
    assert.equal(second.warned + second.overdue + second.escalated, 0, "повторных уведомлений нет");

    const notifications = await prisma.notification.count({
      where: { serverId, eventType: "DEADLINE_OVERDUE" },
    });
    assert.equal(notifications, 1);
  });

  it("14. уведомления попадают в outbox и забираются один раз", async () => {
    const repo = new PrismaNotificationRepository(prisma);

    const batch = await repo.claimPending(100, new Date());
    assert.ok(batch.length > 0);

    const again = await repo.claimPending(100, new Date());
    assert.equal(again.length, 0, "два воркера не заберут одно уведомление");

    const created = batch.find((n) => n.eventType === "CASE_CREATED");
    assert.ok(created);
    assert.equal(created.channelId, null, "канал не настроен — доставка будет пропущена, не сбой");
  });

  it("15. после рестарта состояние не теряется и не дублируется", async () => {
    await disconnectPrisma();
    prisma = getPrisma(DATABASE_URL!);

    const { threads } = adapter.parseListing(fixture("forum-section.html"));
    const summary = await makeIngestion(serverId, parserConfigId, statusId).ingestThreads(threads);

    assert.equal(summary.topicsNew, 0, "уже обработанные темы не создаются заново");

    const deadline = await prisma.deadline.findFirstOrThrow({ where: { caseId: caseRecord.id } });
    assert.equal(deadline.state, "OVERDUE", "дедлайн пережил рестарт");
  });

  it("16. данные двух Discord-серверов изолированы", async () => {
    const { threads } = adapter.parseListing(fixture("forum-section.html"));

    const otherStatus = await prisma.caseStatus.findFirstOrThrow({
      where: { serverId: otherServerId },
    });
    const summary = await makeIngestion(otherServerId, otherParserConfigId, otherStatus.id).ingestThreads(
      threads,
    );

    assert.equal(summary.topicsNew, 5, "те же темы форума на другом сервере — отдельные иски");

    const stored = await prisma.case.findMany({
      where: { serverId: otherServerId },
      select: { externalId: true },
    });
    assert.equal(stored.length, 5, "у каждого сервера свой набор обращений");

    const foreign = await prisma.case.count({ where: { serverId, externalId: "3420388" } });
    assert.equal(foreign, 1);

    const deadlinesElsewhere = await prisma.deadline.count({ where: { serverId: otherServerId } });
    assert.equal(deadlinesElsewhere, 0, "дедлайны не протекают между окружениями");
  });

  it("защита от параллельного запуска джобы работает на уровне БД", async () => {
    const locks = new DbLockService(prisma);

    const tokens = await Promise.all(
      Array.from({ length: 4 }, () => locks.acquire(`parser:${parserConfigId}`, 60)),
    );

    const acquired = tokens.filter(Boolean);
    assert.equal(acquired.length, 1, "лок достаётся ровно одному воркеру");

    await locks.release(`parser:${parserConfigId}`, acquired[0]!);
    assert.ok(await locks.acquire(`parser:${parserConfigId}`, 60), "после release лок свободен");
  });

  it("прогон парсера записывается в parser_runs", async () => {
    const runs = new PrismaParserRunRepository(prisma);
    const run = await runs.start(parserConfigId, false);

    await runs.finish(run.id, {
      status: "SUCCESS",
      topicsFound: 5,
      topicsNew: 0,
      topicsSkipped: 5,
      messagesNew: 0,
      errorText: null,
    });

    const stored = await prisma.parserRun.findUniqueOrThrow({ where: { id: run.id } });
    assert.equal(stored.status, "SUCCESS");
    assert.ok(stored.durationMs !== null);

    const config = await prisma.parserConfig.findUniqueOrThrow({ where: { id: parserConfigId } });
    assert.equal(config.consecutiveFailures, 0);
    assert.ok(config.lastSuccessAt);
  });
});
