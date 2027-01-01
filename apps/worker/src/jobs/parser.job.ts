import {
  DocumentClassifier,
  IngestionService,
  type CaseRepository,
  type DeadlineRepository,
  type DocumentTypeRule,
  type EventRepository,
  type LockService,
  type MemberDirectory,
  type MessageRepository,
  type NotificationOutbox,
  type ParserConfigRecord,
  type ParserConfigRepository,
  type ParserRunRepository,
} from "@court/core";
import { createAdapter } from "@court/parser";
import { errorMessage, isTransient, type AppEnv, type Logger } from "@court/shared";

export interface ParserJournal {
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
}

export interface ParserJobDeps {
  parserConfigs: ParserConfigRepository;
  parserRuns: ParserRunRepository;
  cases: CaseRepository;
  messages: MessageRepository;
  events: EventRepository;
  deadlines: DeadlineRepository;
  outbox: NotificationOutbox;
  members: MemberDirectory;
  locks: LockService;
  loadDocumentTypes: (serverId: string) => Promise<DocumentTypeRule[]>;
  env: AppEnv;
  logger: Logger;
  journal?: ParserJournal;
  recordImport?: (entry: { serverId: string; parserConfigId: string; summary: string; after: Record<string, number> }) => Promise<void>;
}

export interface ParserJobResult {
  status: "SUCCESS" | "PARTIAL" | "FAILED" | "SKIPPED_LOCKED";
  topicsFound: number;
  topicsNew: number;
  topicsSkipped: number;
  messagesNew: number;
}

// Проход парсера.
export async function runParserJob(
  deps: ParserJobDeps,
  input: { parserConfigId: string; isManual?: boolean; existingRunId?: string },
): Promise<ParserJobResult> {
  const config = await deps.parserConfigs.getById(input.parserConfigId);

  const closeExistingRun = async (
    status: ParserJobResult["status"],
    errorText: string | null,
  ): Promise<void> => {
    if (!input.existingRunId) return;
    await deps.parserRuns.finish(input.existingRunId, {
      status,
      topicsFound: 0,
      topicsNew: 0,
      topicsSkipped: 0,
      messagesNew: 0,
      errorText,
    });
  };

  if (!config) {
    deps.logger.warn({ parserConfigId: input.parserConfigId }, "Конфигурация парсера не найдена");
    await closeExistingRun("FAILED", "Раздел удалён или недоступен");
    return { status: "FAILED", topicsFound: 0, topicsNew: 0, topicsSkipped: 0, messagesNew: 0 };
  }

  if (!config.isEnabled && !input.isManual) {
    deps.logger.warn({ parserConfigId: config.id }, "Конфигурация парсера отключена");
    return { status: "SKIPPED_LOCKED", topicsFound: 0, topicsNew: 0, topicsSkipped: 0, messagesNew: 0 };
  }

  const lockKey = `parser:${config.id}`;
  const token = await deps.locks.acquire(lockKey, deps.env.JOB_LOCK_TTL_SECONDS);

  if (!token) {
    deps.logger.info({ parserConfigId: config.id }, "Прогон пропущен: другой воркер уже работает");
    const skipped = input.existingRunId
      ? { id: input.existingRunId }
      : await deps.parserRuns.start(config.id, input.isManual ?? false);
    await deps.parserRuns.finish(skipped.id, {
      status: "SKIPPED_LOCKED",
      topicsFound: 0,
      topicsNew: 0,
      topicsSkipped: 0,
      messagesNew: 0,
      errorText: null,
    });
    return { status: "SKIPPED_LOCKED", topicsFound: 0, topicsNew: 0, topicsSkipped: 0, messagesNew: 0 };
  }

  const run = input.existingRunId
    ? { id: input.existingRunId }
    : await deps.parserRuns.start(config.id, input.isManual ?? false);
  const startedAt = Date.now();

  try {
    const result = await executeRun(deps, config);

    await deps.parserRuns.finish(run.id, {
      status: result.warnings.length > 0 ? "PARTIAL" : "SUCCESS",
      topicsFound: result.topicsFound,
      topicsNew: result.topicsNew,
      topicsSkipped: result.topicsSkipped,
      messagesNew: result.messagesNew,
      errorText: result.warnings.length > 0 ? result.warnings.slice(0, 10).join("; ") : null,
    });

    if (config.consecutiveFailures > 0) {
      await deps.outbox.enqueue({
        serverId: config.serverId,
        eventType: "PARSER_RECOVERED",
        dedupeKey: `parser:${config.id}:recovered:${run.id}`,
        payload: { parserConfigId: config.id, failuresBefore: config.consecutiveFailures },
      });
    }

    const summary = {
      parserConfigId: config.id,
      durationMs: Date.now() - startedAt,
      found: result.topicsFound,
      new: result.topicsNew,
      skipped: result.topicsSkipped,
      messagesNew: result.messagesNew,
      warnings: result.warnings.length,
    };

    const headline = result.topicsNew === 0 && result.warnings.length === 0 ? "Прогон парсера завершён: новых тем не найдено" : "Прогон парсера завершён";
    if (deps.journal) deps.journal.info(headline, summary);
    else deps.logger.info(summary, headline);

    // Одна сводная запись за прогон, только для журнала среды разработчика.
    if (result.topicsNew > 0 && deps.recordImport) {
      await deps
        .recordImport({
          serverId: config.serverId,
          parserConfigId: config.id,
          summary: `Парсер «${config.displayName}»: новых тем ${result.topicsNew}, новых сообщений ${result.messagesNew}`,
          after: { topicsFound: result.topicsFound, topicsNew: result.topicsNew, messagesNew: result.messagesNew },
        })
        .catch((err: unknown) => deps.logger.warn({ parserConfigId: config.id, err: errorMessage(err) }, "Не удалось записать итог разбора форума"));
    }

    if (result.warnings.length > 0) {
      deps.journal?.warn("Часть данных не разобрана", {
        parserConfigId: config.id,
        warnings: result.warnings.slice(0, 10),
      });
    }

    return {
      status: result.warnings.length > 0 ? "PARTIAL" : "SUCCESS",
      topicsFound: result.topicsFound,
      topicsNew: result.topicsNew,
      topicsSkipped: result.topicsSkipped,
      messagesNew: result.messagesNew,
    };
  } catch (err) {
    const message = errorMessage(err);
    if (deps.journal) deps.journal.error("Прогон парсера упал", { parserConfigId: config.id, err: message });
    else deps.logger.error({ parserConfigId: config.id, err: message }, "Прогон парсера упал");

    await deps.parserRuns.finish(run.id, {
      status: "FAILED",
      topicsFound: 0,
      topicsNew: 0,
      topicsSkipped: 0,
      messagesNew: 0,
      errorText: message,
    });

    if (config.consecutiveFailures === 0) {
      await deps.outbox.enqueue({
        serverId: config.serverId,
        eventType: "PARSER_ERROR",
        dedupeKey: `parser:${config.id}:error:${new Date().toISOString().slice(0, 13)}`,
        payload: { parserConfigId: config.id, error: message, transient: isTransient(err) },
      });
    }

    return { status: "FAILED", topicsFound: 0, topicsNew: 0, topicsSkipped: 0, messagesNew: 0 };
  } finally {
    await deps.locks.release(lockKey, token);
  }
}

async function executeRun(
  deps: ParserJobDeps,
  config: ParserConfigRecord,
): Promise<{
  topicsFound: number;
  topicsNew: number;
  topicsSkipped: number;
  messagesNew: number;
  warnings: string[];
}> {
  const adapter = createAdapter({
    adapter: config.adapter,
    baseUrl: config.baseUrl,
    selectors: config.selectors,
    maxPages: config.maxPages,
    logger: deps.logger,
    http: {
      timeoutMs: config.requestTimeoutMs,
      maxRetries: deps.env.PARSER_MAX_RETRIES,
      retryBaseDelayMs: deps.env.PARSER_RETRY_BASE_DELAY_MS,
      userAgent: config.userAgent ?? deps.env.PARSER_USER_AGENT,
      minRequestIntervalMs: deps.env.PARSER_MIN_REQUEST_INTERVAL_MS,
      logger: deps.logger,
    },
  });

  const ingestion = new IngestionService(
    {
      cases: deps.cases,
      messages: deps.messages,
      events: deps.events,
      deadlines: deps.deadlines,
      outbox: deps.outbox,
      members: deps.members,
      classifier: new DocumentClassifier(await deps.loadDocumentTypes(config.serverId)),
      clock: { now: () => new Date() },
      logger: deps.logger,
    },
    {
      serverId: config.serverId,
      parserConfigId: config.id,
      deadlineHours: config.deadlineHours,
      defaultStatusId: config.defaultStatusId,
      skipSticky: !config.includeSticky,
      addToCases: config.addToCases,
      sectionName: config.displayName,
      notifyEnabled: config.notifyEnabled,
      notifyChannelId: config.notifyChannelId,
      notifyWebhookUrl: config.notifyWebhookUrl,
      notifyText: config.notifyText,
      forumChannelId: config.forumChannelId,
      forumWebhookUrl: config.forumWebhookUrl,
      forumText: config.forumText,
      forumMentions: config.forumMentions,
      notifyMentions: config.notifyMentions,
    },
  );

  const listing = await adapter.listThreads({
    sectionUrl: config.sectionUrl,
    maxPages: config.maxPages,
    includeSticky: config.includeSticky,
  });

  const before = new Map<string, Date | null>();
  for (const thread of listing.threads) {
    const existing = await deps.cases.findByExternalId(config.serverId, thread.externalId);
    before.set(thread.externalId, existing?.lastActivityAt ?? null);
  }

  const summary = await ingestion.ingestThreads(listing.threads);
  const warnings = [...listing.warnings];
  let messagesNew = 0;

  for (const thread of listing.threads) {
    if (!config.includeSticky && thread.isSticky) continue;
    if (thread.isAnnouncement) continue;

    const previous = before.get(thread.externalId) ?? null;
    const hasNewActivity =
      previous === null ||
      (thread.lastActivityAt !== null && thread.lastActivityAt.getTime() > previous.getTime());

    if (!hasNewActivity) continue;

    const caseRecord = await deps.cases.findByExternalId(config.serverId, thread.externalId);
    if (!caseRecord) continue;

    try {
      const page = await adapter.fetchThread({
        threadUrl: caseRecord.url,
        afterExternalId: caseRecord.lastSeenMessageExternalId,
        maxPages: config.threadMaxPages,
      });
      warnings.push(...page.warnings.map((w) => `${thread.externalId}: ${w}`));

      const postsSummary = await ingestion.ingestPosts(caseRecord, page.posts);
      messagesNew += postsSummary.messagesNew;
    } catch (err) {
      warnings.push(`${thread.externalId}: ${errorMessage(err)}`);
      deps.logger.warn(
        { caseId: caseRecord.id, externalId: thread.externalId, err: errorMessage(err) },
        "Тема не разобрана, продолжаем",
      );
    }
  }

  return {
    topicsFound: summary.topicsFound,
    topicsNew: summary.topicsNew,
    topicsSkipped: summary.topicsSkipped,
    messagesNew,
    warnings,
  };
}
