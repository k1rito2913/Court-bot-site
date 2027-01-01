export interface ForumThreadSummary {
  externalId: string;
  url: string;
  title: string;
  prefix: string | null;
  prefixId: string | null;
  authorName: string | null;
  createdAt: Date | null;
  lastActivityAt: Date | null;
  lastPosterName: string | null;
  repliesCount: number;
  viewsCount: number;
  isSticky: boolean;
  isLocked: boolean;
  isAnnouncement: boolean;
}

export interface ForumAttachment {
  name: string;
  url: string | null;
}

export interface ForumPost {
  externalId: string;
  url: string | null;
  authorName: string;
  authorExternalId: string | null;
  postedAt: Date;
  content: string;
  attachments: ForumAttachment[];
  postNumber: number | null;
  isFirstPost: boolean;
}

export interface ListThreadsInput {
  sectionUrl: string;
  maxPages?: number;
  includeSticky?: boolean;
}

export interface ListThreadsResult {
  threads: ForumThreadSummary[];
  pagesFetched: number;
  warnings: string[];
}

export interface FetchThreadInput {
  threadUrl: string;
  afterExternalId?: string | null;
  maxPages?: number;
  fromLastPage?: boolean;
}

export interface FetchThreadResult {
  externalId: string | null;
  title: string | null;
  prefix: string | null;
  isLocked: boolean;
  posts: ForumPost[];
  pagesFetched: number;
  warnings: string[];
}

export interface ConnectionTestResult {
  ok: boolean;
  httpStatus: number | null;
  durationMs: number;
  threadsDetected: number;
  message: string;
  // Заголовок раздела со страницы форума.
  sectionTitle?: string | null;
}

// Адаптер форума.
export interface ForumAdapter {
  readonly key: string;
  listThreads(input: ListThreadsInput): Promise<ListThreadsResult>;
  fetchThread(input: FetchThreadInput): Promise<FetchThreadResult>;
  testConnection(sectionUrl: string): Promise<ConnectionTestResult>;
}

export interface AdapterOptions {
  baseUrl: string;
  selectors?: Record<string, string>;
  maxPages?: number;
}
