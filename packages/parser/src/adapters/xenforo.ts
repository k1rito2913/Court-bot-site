import { load, type CheerioAPI } from "cheerio";
import type { AnyNode } from "domhandler";
import { stableHash, PermanentError } from "@court/shared";
import type { HttpClient } from "../http";
import type {
  AdapterOptions,
  ConnectionTestResult,
  FetchThreadInput,
  FetchThreadResult,
  ForumAdapter,
  ForumAttachment,
  ForumPost,
  ForumThreadSummary,
  ListThreadsInput,
  ListThreadsResult,
} from "../types";

// XenForo 2.x.
export const XENFORO_DEFAULT_SELECTORS = {
  threadList: ".structItemContainer-group.js-threadList",
  stickyGroup: ".structItemContainer-group--sticky",
  threadItem: ".structItem--thread",
  threadTitleLink: '.structItem-title a[data-tp-primary="on"]',
  threadTitleFallback: ".structItem-title a:not(.labelLink)",
  threadPrefix: ".structItem-title .labelLink .label",
  threadPrefixLink: ".structItem-title a.labelLink",
  threadStartDate: ".structItem-startDate",
  threadMeta: ".structItem-cell--meta",
  threadLatest: ".structItem-cell--latest",
  pageNavNext: ".pageNav-jump--next",
  forumView: ".structItemContainer, .block--forumThreads, [data-template=\"forum_view\"], .js-threadList",
  emptyForumNotice: ".structItemContainer .blockMessage, .block-body .blockMessage, .block--forumThreads .blockMessage",

  post: 'article[data-content^="post-"]',
  postAuthorLink: ".message-userDetails .username, .message-name .username",
  postTime: ".message-attribution-main time, .message-attribution time",
  postPermalink: '.message-attribution-main a[href*="/post-"]',
  postNumber: ".message-attribution-opposite a",
  postBody: ".message-body .bbWrapper",
  postAttachmentName: ".message-attachments .file-name",
  postInlineAttachment: '.bbWrapper img[src*="/attachments/"]',
  threadTitleValue: ".p-title-value",
  threadLockedFlag: ".p-title-value .label--locked, .blockMessage--locked",
} as const;

type SelectorMap = Record<string, string>;

const THREAD_ID_FROM_URL = /\/threads\/[^/]*?\.(\d+)/;
const THREAD_ID_FROM_CLASS = /js-threadListItem-(\d+)/;
const POST_ID_FROM_CONTENT = /^post-(\d+)$/;
const POST_NUMBER = /#\s*([\d\s\u00a0]+)/;
const PREFIX_ID_FROM_URL = /[?&]prefix_id=(\d+)/;

const ANNOUNCEMENT_PREFIXES = new Set(["важно"]);

// Служебная тема раздела.
export function isAnnouncementThread(thread: { isSticky: boolean; isLocked: boolean; prefix: string | null }): boolean {
  if (!thread.isSticky) return false;
  const prefix = thread.prefix?.trim().toLowerCase() ?? "";
  if (ANNOUNCEMENT_PREFIXES.has(prefix)) return true;
  return thread.isLocked && prefix === "";
}

export class XenForoAdapter implements ForumAdapter {
  readonly key = "xenforo-html";
  private readonly selectors: SelectorMap;

  constructor(
    private readonly http: HttpClient,
    private readonly options: AdapterOptions,
  ) {
    this.selectors = { ...XENFORO_DEFAULT_SELECTORS, ...(options.selectors ?? {}) };
  }

  private sel(key: keyof typeof XENFORO_DEFAULT_SELECTORS): string {
    return this.selectors[key] ?? XENFORO_DEFAULT_SELECTORS[key];
  }

  async listThreads(input: ListThreadsInput): Promise<ListThreadsResult> {
    const maxPages = input.maxPages ?? this.options.maxPages ?? 1;
    const threads: ForumThreadSummary[] = [];
    const warnings: string[] = [];
    const seen = new Set<string>();
    let pagesFetched = 0;

    for (let page = 1; page <= maxPages; page++) {
      const url = page === 1 ? input.sectionUrl : this.pageUrl(input.sectionUrl, page);
      const res = await this.http.get(url);
      pagesFetched++;

      const parsed = this.parseListing(res.body, {
        includeSticky: input.includeSticky ?? false,
      });
      warnings.push(...parsed.warnings.map((w) => `стр. ${page}: ${w}`));

      for (const thread of parsed.threads) {
        if (seen.has(thread.externalId)) continue;
        seen.add(thread.externalId);
        threads.push(thread);
      }

      if (!parsed.hasNextPage) break;
    }

    return { threads, pagesFetched, warnings };
  }

  // Разбор листинга.
  parseListing(
    html: string,
    opts: { includeSticky?: boolean } = {},
  ): { threads: ForumThreadSummary[]; warnings: string[]; hasNextPage: boolean; empty: boolean } {
    const $ = load(html);
    const warnings: string[] = [];
    const threads: ForumThreadSummary[] = [];

    const stickyIds = new Set<string>();
    $(this.sel("stickyGroup"))
      .find(this.sel("threadItem"))
      .each((_, el) => {
        const id = this.threadIdFrom($, el);
        if (id) stickyIds.add(id);
      });

    const scope = opts.includeSticky ? $(this.sel("threadItem")) : this.normalThreads($);

    const isForumPage =
      $(this.sel("forumView")).length > 0 || $(this.sel("stickyGroup")).length > 0 || $(this.sel("emptyForumNotice")).length > 0;
    const empty = scope.length === 0 && isForumPage;
    if (scope.length === 0 && !isForumPage) {
      warnings.push("не найдено ни одной темы и не распознана страница раздела — вероятно, изменилась разметка форума");
    }

    scope.each((_, el) => {
      const parsed = this.parseThreadItem($, el, stickyIds);
      if ("warning" in parsed) {
        warnings.push(parsed.warning);
        return;
      }
      threads.push(parsed.thread);
    });

    return { threads, warnings, hasNextPage: $(this.sel("pageNavNext")).length > 0, empty };
  }

  private normalThreads($: CheerioAPI) {
    const list = $(this.sel("threadList")).find(this.sel("threadItem"));
    if (list.length > 0) return list;
    return $(this.sel("threadItem")).filter((_, el) => $(el).closest(this.sel("stickyGroup")).length === 0);
  }

  private parseThreadItem(
    $: CheerioAPI,
    el: AnyNode,
    stickyIds: Set<string>,
  ): { thread: ForumThreadSummary } | { warning: string } {
    const $item = $(el);

    const externalId = this.threadIdFrom($, el);
    if (!externalId) {
      const title = $item.find(this.sel("threadTitleLink")).text().trim();
      return { warning: `не удалось определить ID темы${title ? ` «${title}»` : ""}` };
    }

    let $title = $item.find(this.sel("threadTitleLink")).first();
    if ($title.length === 0) $title = $item.find(this.sel("threadTitleFallback")).first();

    const title = $title.text().trim();
    if (!title) return { warning: `тема ${externalId}: пустой заголовок` };

    const startHref = $item.find(this.sel("threadStartDate")).find("a").attr("href");
    const url = this.canonicalThreadUrl(startHref ?? $title.attr("href") ?? "", externalId);

    const $prefix = $item.find(this.sel("threadPrefix")).first();
    const prefixHref = $item.find(this.sel("threadPrefixLink")).attr("href") ?? "";

    const $meta = $item.find(this.sel("threadMeta"));
    const metaValues = $meta
      .find("dl")
      .map((_, dl) => this.toInt($(dl).find("dd").text()))
      .get();

    const $latest = $item.find(this.sel("threadLatest"));
    const prefix = $prefix.length > 0 ? $prefix.text().trim() : null;
    const isSticky =
      stickyIds.has(externalId) || $item.hasClass("is-sticky") || $item.find(".structItem-status--sticky").length > 0;
    const isLocked = $item.hasClass("is-locked") || $item.find(".structItem-status--locked").length > 0;

    return {
      thread: {
        externalId,
        url,
        title,
        prefix,
        prefixId: PREFIX_ID_FROM_URL.exec(prefixHref)?.[1] ?? null,
        authorName:
          $item.attr("data-author")?.trim() ||
          $item.find(".structItem-parts .username").first().text().trim() ||
          null,
        createdAt: this.timeFrom($, $item.find(this.sel("threadStartDate")).find("time").get(0)),
        lastActivityAt: this.timeFrom($, $latest.find("time").get(0)),
        lastPosterName: $latest.find(".username").first().text().trim() || null,
        repliesCount: metaValues[0] ?? 0,
        viewsCount: metaValues[1] ?? 0,
        isSticky,
        isLocked,
        isAnnouncement: isAnnouncementThread({ isSticky, isLocked, prefix }),
      },
    };
  }

  async fetchThread(input: FetchThreadInput): Promise<FetchThreadResult> {
    const maxPages = input.maxPages ?? this.options.maxPages ?? 3;
    const warnings: string[] = [];
    const posts: ForumPost[] = [];
    const seen = new Set<string>();

    let externalId: string | null = null;
    let title: string | null = null;
    let prefix: string | null = null;
    let isLocked = false;
    let pagesFetched = 0;

    for (let page = 1; page <= maxPages; page++) {
      const url = page === 1 ? input.threadUrl : this.pageUrl(input.threadUrl, page);

      let body: string;
      try {
        body = (await this.http.get(url)).body;
      } catch (err) {
        if (err instanceof PermanentError && page > 1) {
          warnings.push(`страница ${page} недоступна: ${err.message}`);
          break;
        }
        throw err;
      }
      pagesFetched++;

      const parsed = this.parseThreadPage(body, input.threadUrl);
      externalId ??= parsed.externalId;
      title ??= parsed.title;
      prefix ??= parsed.prefix;
      isLocked ||= parsed.isLocked;
      warnings.push(...parsed.warnings.map((w) => `стр. ${page}: ${w}`));

      for (const post of parsed.posts) {
        if (seen.has(post.externalId)) continue;
        seen.add(post.externalId);
        posts.push(post);
      }

      if (!parsed.hasNextPage) break;
    }

    posts.sort((a, b) => a.postedAt.getTime() - b.postedAt.getTime());

    return {
      externalId,
      title,
      prefix,
      isLocked,
      posts: this.applyCursor(posts, input.afterExternalId ?? null),
      pagesFetched,
      warnings,
    };
  }

  // Курсор постов.
  private applyCursor(posts: ForumPost[], cursor: string | null): ForumPost[] {
    if (!cursor) return posts;

    const cursorNum = Number(cursor);
    if (Number.isFinite(cursorNum) && cursorNum > 0) {
      return posts.filter((p) => {
        const n = Number(p.externalId);
        return Number.isFinite(n) ? n > cursorNum : true;
      });
    }

    const idx = posts.findIndex((p) => p.externalId === cursor);
    return idx === -1 ? posts : posts.slice(idx + 1);
  }

  parseThreadPage(
    html: string,
    threadUrl?: string,
  ): {
    externalId: string | null;
    title: string | null;
    prefix: string | null;
    isLocked: boolean;
    posts: ForumPost[];
    warnings: string[];
    hasNextPage: boolean;
  } {
    const $ = load(html);
    const warnings: string[] = [];
    const posts: ForumPost[] = [];

    const $postEls = $(this.sel("post"));
    if ($postEls.length === 0) {
      warnings.push("на странице темы не найдено ни одного сообщения");
    }

    $postEls.each((_, el) => {
      const parsed = this.parsePost($, el);
      if ("warning" in parsed) {
        warnings.push(parsed.warning);
        return;
      }
      posts.push(parsed.post);
    });

    const $titleEl = $(this.sel("threadTitleValue")).first();
    const prefixText = $titleEl.find(".label").first().text().trim();
    const canonical = $('link[rel="canonical"]').attr("href") ?? threadUrl ?? "";

    return {
      externalId: THREAD_ID_FROM_URL.exec(canonical)?.[1] ?? null,
      title: $titleEl.clone().find(".label, .labelLink").remove().end().text().trim() || null,
      prefix: prefixText || null,
      isLocked: $(this.sel("threadLockedFlag")).length > 0,
      posts,
      warnings,
      hasNextPage: $(this.sel("pageNavNext")).length > 0,
    };
  }

  private parsePost($: CheerioAPI, el: AnyNode): { post: ForumPost } | { warning: string } {
    const $post = $(el);

    const dataContent = $post.attr("data-content") ?? "";
    const idFromContent = POST_ID_FROM_CONTENT.exec(dataContent)?.[1] ?? null;

    const permalink = $post.find(this.sel("postPermalink")).first().attr("href") ?? null;
    const url = permalink ? this.absoluteUrl(permalink) : null;

    const authorName =
      $post.attr("data-author")?.trim() ||
      $post.find(this.sel("postAuthorLink")).first().text().trim();

    const postedAt = this.timeFrom($, $post.find(this.sel("postTime")).get(0));
    if (!postedAt) {
      return { warning: `сообщение ${idFromContent ?? "?"}: не удалось определить дату` };
    }

    const $body = $post.find(this.sel("postBody")).first().clone();
    $body.find("blockquote, .bbCodeBlock").remove();
    const content = this.normalizeText($body.text());

    const attachments = this.parseAttachments($, $post);

    const numberText = $post.find(this.sel("postNumber")).first().text();
    const postNumber = this.toIntOrNull(POST_NUMBER.exec(numberText)?.[1]);

    const externalId =
      idFromContent ?? stableHash(url, authorName, postedAt.toISOString(), content.slice(0, 200));

    return {
      post: {
        externalId,
        url,
        authorName: authorName || "unknown",
        authorExternalId:
          $post.find("[data-user-id]").first().attr("data-user-id")?.trim() ?? null,
        postedAt,
        content,
        attachments,
        postNumber,
        isFirstPost: postNumber === 1,
      },
    };
  }

  private parseAttachments($: CheerioAPI, $post: ReturnType<CheerioAPI>): ForumAttachment[] {
    const result: ForumAttachment[] = [];
    const seen = new Set<string>();

    const push = (name: string | undefined, href: string | undefined): void => {
      const clean = (name ?? "").trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      result.push({ name: clean, url: href ? this.absoluteUrl(href) : null });
    };

    $post.find(this.sel("postAttachmentName")).each((_, a) => {
      push($(a).text(), $(a).attr("href"));
    });

    $post.find(this.sel("postInlineAttachment")).each((_, img) => {
      const $img = $(img);
      push($img.attr("alt") ?? $img.attr("title"), $img.attr("src"));
    });

    return result;
  }

  async testConnection(sectionUrl: string): Promise<ConnectionTestResult> {
    const startedAt = Date.now();
    try {
      const res = await this.http.get(sectionUrl);
      const parsed = this.parseListing(res.body);
      const title = load(res.body)(this.sel("threadTitleValue")).first().text().replace(/\s+/g, " ").trim();
      return {
        sectionTitle: title || null,
        ok: parsed.threads.length > 0,
        httpStatus: res.status,
        durationMs: Date.now() - startedAt,
        threadsDetected: parsed.threads.length,
        message:
          parsed.threads.length > 0
            ? `Найдено тем: ${parsed.threads.length}`
            : `Страница получена, но темы не распознаны. ${parsed.warnings.join("; ")}`,
      };
    } catch (err) {
      return {
        ok: false,
        httpStatus: null,
        durationMs: Date.now() - startedAt,
        threadsDetected: 0,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private threadIdFrom($: CheerioAPI, el: AnyNode): string | null {
    const $item = $(el);
    const cls = $item.attr("class") ?? "";
    const fromClass = THREAD_ID_FROM_CLASS.exec(cls)?.[1];
    if (fromClass) return fromClass;

    const hrefs = [
      $item.find(this.sel("threadStartDate")).find("a").attr("href"),
      $item.find(this.sel("threadTitleLink")).attr("href"),
      $item.find(this.sel("threadLatest")).find("a").attr("href"),
    ];
    for (const href of hrefs) {
      const id = href ? THREAD_ID_FROM_URL.exec(href)?.[1] : undefined;
      if (id) return id;
    }
    return null;
  }

  private canonicalThreadUrl(href: string, externalId: string): string {
    const match = /\/threads\/([^/]*?\.\d+)/.exec(href);
    const slug = match?.[1] ?? `thread.${externalId}`;
    return this.absoluteUrl(`/threads/${slug}/`);
  }

  private pageUrl(base: string, page: number): string {
    const withSlash = base.endsWith("/") ? base : `${base}/`;
    return new URL(`page-${page}`, withSlash).toString();
  }

  private absoluteUrl(href: string): string {
    try {
      return new URL(href, this.options.baseUrl).toString();
    } catch {
      return href;
    }
  }

  private timeFrom($: CheerioAPI, el: AnyNode | undefined): Date | null {
    if (!el) return null;
    const $el = $(el);

    const ts = Number($el.attr("data-timestamp"));
    if (Number.isFinite(ts) && ts > 0) return new Date(ts * 1000);

    const iso = $el.attr("datetime");
    if (iso) {
      const parsed = new Date(iso);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    return null;
  }

  private normalizeText(value: string): string {
    return value.replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  }

  private toInt(value: string): number {
    return this.toIntOrNull(value) ?? 0;
  }

  private toIntOrNull(value: string | undefined): number | null {
    if (!value) return null;
    const clean = value.replace(/[\s\u00a0]/g, "").replace(",", ".");
    const scaled = /^(\d+(?:\.\d+)?)(K|M|К|М)$/i.exec(clean);
    if (scaled?.[1]) {
      const unit = (scaled[2] ?? "").toUpperCase();
      return Math.round(Number(scaled[1]) * (unit === "K" || unit === "К" ? 1_000 : 1_000_000));
    }
    const n = Number.parseInt(clean, 10);
    return Number.isFinite(n) ? n : null;
  }
}
