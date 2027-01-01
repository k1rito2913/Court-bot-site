import type {
  AssigneeRecord,
  CaseRecord,
  CaseRepository,
  CreateCaseInput,
  CreateDeadlineInput,
  CreateEventInput,
  CreateMessageInput,
  DeadlineRecord,
  DeadlineRepository,
  DeadlineSweepQuery,
  EnqueueNotificationInput,
  EventRecord,
  EventRepository,
  MemberDirectory,
  MessageRecord,
  MessageRepository,
  NotificationOutbox,
  UpsertResult,
} from "../src/ports";

let counter = 0;
const nextId = (prefix: string): string => `${prefix}-${++counter}`;

export class FakeCaseRepository implements CaseRepository {
  readonly byExternalId = new Map<string, CaseRecord>();
  readonly assignees = new Map<string, AssigneeRecord[]>();
  readonly updates: { caseId: string; patch: Record<string, unknown> }[] = [];

  async createIfAbsent(input: CreateCaseInput): Promise<UpsertResult<CaseRecord>> {
    const key = `${input.serverId}:${input.externalId}`;
    const existing = this.byExternalId.get(key);
    if (existing) return { record: existing, created: false };

    const record: CaseRecord = {
      id: nextId("case"),
      serverId: input.serverId,
      externalId: input.externalId,
      url: input.url,
      title: input.title,
      statusId: input.statusId,
      lastSeenMessageExternalId: null,
      lastActivityAt: input.lastActivityAt,
      processingState: "DISCOVERED",
    };
    this.byExternalId.set(key, record);
    return { record, created: true };
  }

  async findByExternalId(serverId: string, externalId: string): Promise<CaseRecord | null> {
    return this.byExternalId.get(`${serverId}:${externalId}`) ?? null;
  }

  async updateActivity(caseId: string, patch: Record<string, unknown>): Promise<void> {
    this.updates.push({ caseId, patch });
  }

  async listActiveAssignees(caseId: string): Promise<AssigneeRecord[]> {
    return this.assignees.get(caseId) ?? [];
  }
}

export class FakeMessageRepository implements MessageRepository {
  readonly rows = new Map<string, MessageRecord>();

  async createIfAbsent(input: CreateMessageInput): Promise<UpsertResult<MessageRecord>> {
    const key = `${input.caseId}:${input.externalId}`;
    const existing = this.rows.get(key);
    if (existing) return { record: existing, created: false };

    const record: MessageRecord = {
      id: nextId("msg"),
      caseId: input.caseId,
      externalId: input.externalId,
      documentTypeKey: input.documentTypeKey,
      authorMemberId: input.authorMemberId,
      postedAt: input.postedAt,
    };
    this.rows.set(key, record);
    return { record, created: true };
  }
}

export class FakeEventRepository implements EventRepository {
  readonly rows = new Map<string, EventRecord>();
  readonly inputs: CreateEventInput[] = [];

  async createIfAbsent(input: CreateEventInput): Promise<UpsertResult<EventRecord>> {
    const key = `${input.serverId}:${input.idempotencyKey}`;
    const existing = this.rows.get(key);
    if (existing) return { record: existing, created: false };

    this.inputs.push(input);

    const record: EventRecord = {
      id: nextId("evt"),
      type: input.type,
      idempotencyKey: input.idempotencyKey,
    };
    this.rows.set(key, record);
    return { record, created: true };
  }
}

export class FakeDeadlineRepository implements DeadlineRepository {
  readonly rows = new Map<string, DeadlineRecord>();
  readonly escalations: { id: string; level: number }[] = [];
  private readonly servers = new Map<string, string>();

  async createIfAbsent(input: CreateDeadlineInput): Promise<UpsertResult<DeadlineRecord>> {
    const key = `${input.caseId}:${input.triggerEventId}:${input.expectedAction}`;
    const existing = this.rows.get(key);
    if (existing) return { record: existing, created: false };

    const record: DeadlineRecord = {
      id: nextId("dl"),
      caseId: input.caseId,
      responsibleMemberId: input.responsibleMemberId,
      expectedAction: input.expectedAction,
      startedAt: input.startedAt,
      dueAt: input.dueAt,
      state: "PENDING",
      escalationLevel: 0,
    };
    this.rows.set(key, record);
    this.servers.set(record.id, input.serverId);
    return { record, created: true };
  }

  async listOpenByCase(caseId: string): Promise<DeadlineRecord[]> {
    return [...this.rows.values()].filter(
      (d) => d.caseId === caseId && (d.state === "PENDING" || d.state === "OVERDUE"),
    );
  }

  async complete(deadlineId: string): Promise<void> {
    for (const row of this.rows.values()) {
      if (row.id === deadlineId) row.state = "COMPLETED";
    }
  }

  async cancel(deadlineId: string): Promise<void> {
    for (const row of this.rows.values()) {
      if (row.id === deadlineId) row.state = "CANCELLED";
    }
  }

  async listDueForEscalation({ now, warnBefore, escalateBefore, limit, serverId }: DeadlineSweepQuery): Promise<DeadlineRecord[]> {
    return [...this.rows.values()]
      .filter((d) => d.state === "PENDING" || d.state === "OVERDUE")
      .filter((d) => (d.escalationLevel < 1 && d.dueAt <= warnBefore)
        || (d.escalationLevel < 2 && d.dueAt <= now)
        || (d.escalationLevel < 3 && d.dueAt <= escalateBefore))
      .filter((d) => !serverId || this.servers.get(d.id) === serverId)
      .slice(0, limit);
  }

  async markEscalated(deadlineId: string, level: number): Promise<void> {
    for (const row of this.rows.values()) {
      if (row.id === deadlineId) {
        row.escalationLevel = level;
        if (level >= 2) row.state = "OVERDUE";
      }
    }
    this.escalations.push({ id: deadlineId, level });
  }
}

export class FakeOutbox implements NotificationOutbox {
  readonly sent: EnqueueNotificationInput[] = [];
  private readonly keys = new Set<string>();

  async enqueue(input: EnqueueNotificationInput): Promise<{ enqueued: boolean }> {
    const key = `${input.serverId}:${input.dedupeKey}`;
    if (this.keys.has(key)) return { enqueued: false };
    this.keys.add(key);
    this.sent.push(input);
    return { enqueued: true };
  }

  byType(type: string): EnqueueNotificationInput[] {
    return this.sent.filter((n) => n.eventType === type);
  }
}

export class FakeMemberDirectory implements MemberDirectory {
  constructor(private readonly members: AssigneeRecord[] = []) {}

  async findByForumUsername(_serverId: string, forumUsername: string): Promise<AssigneeRecord | null> {
    return (
      this.members.find(
        (m) => m.forumUsername?.toLowerCase() === forumUsername.toLowerCase(),
      ) ?? null
    );
  }
}

export const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
  trace: () => undefined,
  fatal: () => undefined,
} as unknown as import("@court/shared").Logger;
