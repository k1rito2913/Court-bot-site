import type { ForumPost, ForumThreadSummary } from "@court/parser";
import type { Logger } from "@court/shared";
import type { DocumentClassifier } from "../classifier";
import type {
  CaseRecord,
  CaseRepository,
  Clock,
  DeadlineRepository,
  EventRepository,
  MemberDirectory,
  MessageRepository,
  NotificationOutbox,
} from "../ports";

export interface IngestionConfig {
  serverId: string;
  parserConfigId: string;
  deadlineHours: number;
  defaultStatusId: string | null;
  skipSticky: boolean;
  addToCases: boolean;
  sectionName: string;
  notifyEnabled: boolean;
  notifyChannelId: string | null;
  notifyWebhookUrl?: string | null;
  notifyText?: string | null;
  forumChannelId: string | null;
  forumWebhookUrl?: string | null;
  forumText?: string | null;
  forumMentions?: string[];
  notifyMentions: string[];
}

export interface IngestSummary {
  topicsFound: number;
  topicsNew: number;
  topicsSkipped: number;
  messagesNew: number;
  deadlinesOpened: number;
  deadlinesClosed: number;
}

const emptySummary = (): IngestSummary => ({
  topicsFound: 0,
  topicsNew: 0,
  topicsSkipped: 0,
  messagesNew: 0,
  deadlinesOpened: 0,
  deadlinesClosed: 0,
});

export interface IngestionDeps {
  cases: CaseRepository;
  messages: MessageRepository;
  events: EventRepository;
  deadlines: DeadlineRepository;
  outbox: NotificationOutbox;
  members: MemberDirectory;
  classifier: DocumentClassifier;
  clock: Clock;
  logger: Logger;
}

// Приём данных с форума.
export class IngestionService {
  constructor(
    private readonly deps: IngestionDeps,
    private readonly config: IngestionConfig,
  ) {}

  async ingestThreads(threads: ForumThreadSummary[]): Promise<IngestSummary> {
    const summary = emptySummary();

    for (const thread of threads) {
      if (this.config.skipSticky && thread.isSticky) continue;
      summary.topicsFound++;

      if (thread.isAnnouncement) {
        await this.ingestAnnouncement(thread);
        summary.topicsSkipped++;
        continue;
      }

      const { record, created } = await this.deps.cases.createIfAbsent({
        serverId: this.config.serverId,
        parserConfigId: this.config.parserConfigId,
        externalId: thread.externalId,
        url: thread.url,
        title: thread.title,
        authorExternalName: thread.authorName,
        sourceCreatedAt: thread.createdAt,
        lastActivityAt: thread.lastActivityAt,
        repliesCount: thread.repliesCount,
        statusId: this.config.defaultStatusId,
        listedAsCase: this.config.addToCases,
      });

      if (!created) {
        summary.topicsSkipped++;
        if (thread.lastActivityAt) {
          await this.deps.cases.updateActivity(record.id, {
            lastActivityAt: thread.lastActivityAt,
            repliesCount: thread.repliesCount,
          });
        }
        continue;
      }

      summary.topicsNew++;
      this.deps.logger.info(
        { caseId: record.id, externalId: thread.externalId },
        "Обнаружено новое обращение",
      );

      const event = await this.deps.events.createIfAbsent({
        serverId: this.config.serverId,
        caseId: record.id,
        type: "CASE_DISCOVERED",
        idempotencyKey: `case:${record.id}:discovered`,
        payload: { externalId: thread.externalId, title: thread.title, url: thread.url },
      });

      if (event.created) {
        const payload = {
          caseId: record.id,
          caseTitle: thread.title,
          caseUrl: thread.url,
          listedAsCase: this.config.addToCases,
          sectionName: this.config.sectionName,
          overrideMentions: this.config.notifyMentions,
        };

        const text = (value: string | null | undefined) => (value?.trim() ? { contentText: value.trim() } : {});

        // Вебхук, канал раздела или общий канал из настроек уведомлений.
        if (this.config.notifyEnabled) {
          const target = this.config.notifyWebhookUrl
            ? { overrideWebhookUrl: this.config.notifyWebhookUrl, overrideMentions: [] }
            : this.config.notifyChannelId
              ? { overrideChannelId: this.config.notifyChannelId, overrideChannelKind: "TEXT" }
              : {};
          await this.deps.outbox.enqueue({
            serverId: this.config.serverId,
            eventType: "CASE_CREATED",
            dedupeKey: `case:${record.id}:created`,
            payload: { ...payload, ...target, ...text(this.config.notifyText) },
          });
        }

        if (this.config.forumWebhookUrl || this.config.forumChannelId) {
          const target = this.config.forumWebhookUrl
            ? { overrideWebhookUrl: this.config.forumWebhookUrl, overrideWebhookForum: true, overrideMentions: [] }
            : {
                overrideChannelId: this.config.forumChannelId,
                overrideChannelKind: "FORUM",
                overrideMentions: this.config.forumMentions ?? [],
              };
          await this.deps.outbox.enqueue({
            serverId: this.config.serverId,
            eventType: "CASE_CREATED",
            dedupeKey: `case:${record.id}:created:forum`,
            payload: { ...payload, ...target, ...text(this.config.forumText) },
          });
        }
      }
    }

    return summary;
  }

  private async ingestAnnouncement(thread: ForumThreadSummary): Promise<void> {
    const { record, created } = await this.deps.cases.createIfAbsent({
      serverId: this.config.serverId,
      parserConfigId: this.config.parserConfigId,
      externalId: thread.externalId,
      url: thread.url,
      title: thread.title,
      authorExternalName: thread.authorName,
      sourceCreatedAt: thread.createdAt,
      lastActivityAt: thread.lastActivityAt,
      repliesCount: thread.repliesCount,
      statusId: this.config.defaultStatusId,
      listedAsCase: false,
    });

    if (created) {
      this.deps.logger.info(
        { caseId: record.id, externalId: thread.externalId },
        "Служебная тема раздела сохранена без добавления в обращения",
      );
      return;
    }

    await this.deps.cases.updateActivity(record.id, {
      listedAsCase: false,
      ...(thread.lastActivityAt ? { lastActivityAt: thread.lastActivityAt } : {}),
      repliesCount: thread.repliesCount,
    });

    for (const deadline of await this.deps.deadlines.listOpenByCase(record.id)) {
      await this.deps.deadlines.cancel(deadline.id, "Служебная тема раздела — не обращение");
    }
  }

  async ingestPosts(caseRecord: CaseRecord, posts: ForumPost[]): Promise<IngestSummary> {
    const summary = emptySummary();
    if (posts.length === 0) return summary;

    const assignees = await this.deps.cases.listActiveAssignees(caseRecord.id);
    const judgeForumNames = new Set<string>();
    const secretaryForumNames = new Set<string>();
    for (const assignee of assignees) {
      const name = assignee.forumUsername?.toLowerCase();
      if (!name) continue;
      if (assignee.role === "JUDGE") judgeForumNames.add(name);
      if (assignee.role === "SECRETARY") secretaryForumNames.add(name);
    }
    const primaryJudge = assignees.find((a) => a.role === "JUDGE") ?? null;

    let lastSeen = caseRecord.lastSeenMessageExternalId;
    let lastActivityAt = caseRecord.lastActivityAt;
    let lastJudgeReplyAt: Date | null = null;
    let lastPartyMessageAt: Date | null = null;

    for (const post of posts) {
      const attachmentNames = post.attachments.map((a) => a.name);

      const classification = this.deps.classifier.classify({
        title: caseRecord.title,
        content: post.content,
        attachmentNames,
        isFirstPost: post.isFirstPost,
      });

      const member = await this.deps.members.findByForumUsername(
        this.config.serverId,
        post.authorName,
      );

      const { record: message, created } = await this.deps.messages.createIfAbsent({
        caseId: caseRecord.id,
        externalId: post.externalId,
        url: post.url,
        authorExternalId: post.authorExternalId,
        authorExternalName: post.authorName,
        authorMemberId: member?.memberId ?? null,
        documentTypeId: classification.typeId,
        documentTypeKey: classification.key,
        content: post.content,
        hasAttachment: attachmentNames.length > 0,
        attachments: post.attachments,
        postedAt: post.postedAt,
        pageNumber: null,
      });

      lastSeen = post.externalId;

      if (!created) continue;

      summary.messagesNew++;
      lastActivityAt = this.maxDate(lastActivityAt, post.postedAt);

      const authorName = post.authorName.toLowerCase();
      const isJudge = judgeForumNames.has(authorName);
      const isCourtSide = isJudge || secretaryForumNames.has(authorName);
      if (isJudge) lastJudgeReplyAt = this.maxDate(lastJudgeReplyAt, post.postedAt);
      else if (!isCourtSide) lastPartyMessageAt = this.maxDate(lastPartyMessageAt, post.postedAt);

      const event = await this.deps.events.createIfAbsent({
        serverId: this.config.serverId,
        caseId: caseRecord.id,
        type: "MESSAGE_ADDED",
        idempotencyKey: `message:${message.id}:added`,
        payload: {
          documentType: classification.key,
          author: post.authorName,
          isCourtSide,
          matchedBy: classification.matchedBy,
          attachments: attachmentNames,
        },
        sourceMessageId: message.id,
      });

      if (event.created) {
        await this.deps.outbox.enqueue({
          serverId: this.config.serverId,
          eventType: this.notificationTypeFor(classification.key),
          dedupeKey: `message:${message.id}:notify`,
          payload: {
            caseId: caseRecord.id,
            caseTitle: caseRecord.title,
            caseUrl: caseRecord.url,
          },
        });
      }

      if (isCourtSide && classification.closesDeadline) {
        summary.deadlinesClosed += await this.closeOpenDeadlines(caseRecord.id, post, message.id);
      } else if (!isCourtSide && classification.startsDeadline && event.created) {
        const opened = await this.openDeadline({
          caseId: caseRecord.id,
          triggerEventId: event.record.id,
          responsibleMemberId: primaryJudge?.memberId ?? null,
          expectedAction: this.expectedActionFor(classification.key),
          startedAt: post.postedAt,
        });
        if (opened) summary.deadlinesOpened++;
      }
    }

    await this.deps.cases.updateActivity(caseRecord.id, {
      lastActivityAt,
      lastSeenMessageExternalId: lastSeen,
      ...(lastJudgeReplyAt ? { lastJudgeReplyAt } : {}),
      ...(lastPartyMessageAt ? { lastPartyMessageAt } : {}),
      processingState: summary.messagesNew > 0 ? "UPDATED" : "PROCESSED",
    });

    return summary;
  }

  private async openDeadline(input: {
    caseId: string;
    triggerEventId: string;
    responsibleMemberId: string | null;
    expectedAction: string;
    startedAt: Date;
  }): Promise<boolean> {
    const dueAt = new Date(input.startedAt.getTime() + this.config.deadlineHours * 3_600_000);

    const { record, created } = await this.deps.deadlines.createIfAbsent({
      serverId: this.config.serverId,
      caseId: input.caseId,
      triggerEventId: input.triggerEventId,
      responsibleMemberId: input.responsibleMemberId,
      expectedAction: input.expectedAction,
      startedAt: input.startedAt,
      dueAt,
    });

    if (!created) return false;

    this.deps.logger.info(
      { caseId: input.caseId, deadlineId: record.id, dueAt, action: input.expectedAction },
      "Создан дедлайн ответа суда",
    );
    await this.deps.events.createIfAbsent({
      serverId: this.config.serverId,
      caseId: input.caseId,
      type: "DEADLINE_CREATED",
      idempotencyKey: `deadline:${record.id}:created`,
      payload: { dueAt: dueAt.toISOString(), expectedAction: input.expectedAction },
    });
    return true;
  }

  private async closeOpenDeadlines(
    caseId: string,
    post: ForumPost,
    messageId: string,
  ): Promise<number> {
    const open = await this.deps.deadlines.listOpenByCase(caseId);
    let closed = 0;

    for (const deadline of open) {
      if (post.postedAt < deadline.startedAt) continue;
      await this.deps.deadlines.complete(deadline.id, post.postedAt, messageId);
      closed++;
      this.deps.logger.info(
        { caseId, deadlineId: deadline.id, respondedAt: post.postedAt },
        "Дедлайн закрыт ответом суда",
      );
    }

    return closed;
  }

  private expectedActionFor(documentKey: string): string {
    switch (documentKey) {
      case "motion":
        return "ANSWER_MOTION";
      case "complaint":
        return "REVIEW_COMPLAINT";
      case "claim":
        return "REVIEW_CLAIM";
      default:
        return "REVIEW_SUBMISSION";
    }
  }

  private notificationTypeFor(_documentKey: string): string {
    return "CASE_MESSAGE";
  }

  private maxDate(a: Date | null, b: Date | null): Date | null {
    if (!a) return b;
    if (!b) return a;
    return a.getTime() >= b.getTime() ? a : b;
  }
}
