import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { availableAdapters } from "../src/adapters/registry";
import { XenForoAdapter, isAnnouncementThread } from "../src/adapters/xenforo";
import type { HttpClient } from "../src/http";

const fixture = (name: string): string =>
  readFileSync(join(__dirname, "fixtures", name), "utf8");

const adapter = new XenForoAdapter({} as HttpClient, {
  baseUrl: "https://forum.gta5rp.com",
});

describe("XenForoAdapter — листинг раздела", () => {
  const html = fixture("forum-section.html");

  it("разбирает все обычные темы и отбрасывает закреплённые", () => {
    const { threads, warnings } = adapter.parseListing(html);
    assert.deepEqual(warnings, []);
    assert.equal(threads.length, 5);
    assert.ok(!threads.some((t) => t.title.includes("ФОРМА ПОДАЧИ")));
  });

  it("берёт ID темы, а не заголовок, как ключ дедупликации", () => {
    const { threads } = adapter.parseListing(html);
    assert.deepEqual(
      threads.map((t) => t.externalId),
      ["3421016", "3420577", "3420388", "3419678", "3419675"],
    );
  });

  it("строит канонический URL без суффиксов /unread и /latest", () => {
    const { threads } = adapter.parseListing(html);
    for (const t of threads) {
      assert.ok(t.url.startsWith("https://forum.gta5rp.com/threads/"), t.url);
      assert.ok(!t.url.includes("/unread"), t.url);
      assert.ok(!t.url.includes("/latest"), t.url);
      assert.ok(t.url.endsWith("/"), t.url);
    }
    assert.equal(
      threads[0]?.url,
      "https://forum.gta5rp.com/threads/ugolovnoye-delo-nodjr-1755-nofc345.3421016/",
    );
  });

  it("вытаскивает поля темы целиком", () => {
    const { threads } = adapter.parseListing(html);
    const complaint = threads.find((t) => t.externalId === "3420577");
    assert.ok(complaint);
    assert.equal(complaint.title, "Жалоба №FC344");
    assert.equal(complaint.authorName, "Cody__Cripson");
    assert.equal(complaint.repliesCount, 1);
    assert.equal(complaint.viewsCount, 2);
    assert.equal(complaint.lastPosterName, "ARTEM_AZARTIK");
    assert.equal(complaint.createdAt?.toISOString(), "2026-08-29T21:11:06.000Z");
    assert.equal(complaint.lastActivityAt?.toISOString(), "2026-09-06T08:54:47.000Z");
    assert.equal(complaint.isLocked, false);
    assert.equal(complaint.isSticky, false);
    assert.equal(complaint.prefix, null);
  });

  it("читает префикс темы и его ID — основа синхронизации статусов", () => {
    const { threads } = adapter.parseListing(html);
    const resolved = threads.find((t) => t.externalId === "3419675");
    assert.equal(resolved?.prefix, "Рассмотрено");
    assert.equal(resolved?.prefixId, "4");
    assert.equal(resolved?.isLocked, true);
  });

  it("не путает заголовок темы со ссылкой на префикс", () => {
    const { threads } = adapter.parseListing(html);
    assert.equal(threads.find((t) => t.externalId === "3419675")?.title, "Исковое заявление №FC341");
  });

  it("помечает форму подачи как служебную тему, а обращения — нет", () => {
    const { threads } = adapter.parseListing(html, { includeSticky: true });
    const form = threads.find((t) => t.externalId === "3418239");
    assert.equal(form?.isAnnouncement, true);
    assert.deepEqual(
      threads.filter((t) => t.isAnnouncement).map((t) => t.externalId),
      ["3418239"],
    );
  });

  it("распознаёт служебную тему по разметке «Закреплено» + «Важно» без группы закреплённых", () => {
    const item = `<div class="structItemContainer-group js-threadList"><div class="structItem structItem--thread js-threadListItem-3418248"><div class="structItem-cell structItem-cell--main">
      <ul class="structItem-statuses">
        <li><i class="structItem-status structItem-status--locked" title="Закрыта"></i></li>
        <li><i class="structItem-status structItem-status--sticky" title="Закреплено"></i></li>
      </ul>
      <div class="structItem-title">
        <a href="/forums/yuridicheskiye-reabilitatsii.2000/?prefix_id=1" class="labelLink" rel="nofollow"><span class="label label--red" dir="auto">Важно</span></a>
        <a href="/threads/forma-podachi-zayavlenii-na-yuridicheskuyu-reabilitatsiyu.3418248/" data-tp-primary="on">ФОРМА ПОДАЧИ ЗАЯВЛЕНИЙ НА ЮРИДИЧЕСКУЮ РЕАБИЛИТАЦИЮ</a>
      </div>
      <div class="structItem-minor"><ul class="structItem-parts">
        <li><a href="/members/floyd11232.564719/" class="username" data-user-id="564719">Floyd11232</a></li>
        <li class="structItem-startDate"><a href="/threads/forma-podachi-zayavlenii-na-yuridicheskuyu-reabilitatsiyu.3418248/"><time class="u-dt" datetime="2026-08-12T23:19:28+0300" data-timestamp="1786565968">12 Авг 2026</time></a></li>
      </ul></div>
    </div></div></div>`;
    const { threads } = adapter.parseListing(item, { includeSticky: true });
    assert.equal(threads[0]?.externalId, "3418248");
    assert.equal(threads[0]?.isSticky, true);
    assert.equal(threads[0]?.isLocked, true);
    assert.equal(threads[0]?.prefix, "Важно");
    assert.equal(threads[0]?.isAnnouncement, true);
  });

  it("закреплённое обращение гражданина служебной темой не считается", () => {
    assert.equal(isAnnouncementThread({ isSticky: true, isLocked: false, prefix: null }), false);
    assert.equal(isAnnouncementThread({ isSticky: true, isLocked: true, prefix: "Рассмотрено" }), false);
    assert.equal(isAnnouncementThread({ isSticky: false, isLocked: true, prefix: "Важно" }), false);
    assert.equal(isAnnouncementThread({ isSticky: true, isLocked: false, prefix: "Важно" }), true);
    assert.equal(isAnnouncementThread({ isSticky: true, isLocked: true, prefix: null }), true);
  });

  it("может включить закреплённые темы по требованию", () => {
    const { threads } = adapter.parseListing(html, { includeSticky: true });
    assert.equal(threads.length, 6);
    assert.equal(threads.find((t) => t.externalId === "3418239")?.isSticky, true);
  });

  it("не падает на пустой или сломанной странице, а возвращает warning", () => {
    const empty = adapter.parseListing("<html><body></body></html>");
    assert.equal(empty.threads.length, 0);
    assert.equal(empty.warnings.length, 1);

    const broken = adapter.parseListing(
      '<div class="structItemContainer-group js-threadList"><div class="structItem structItem--thread"><div class="structItem-title"><a data-tp-primary="on">Тема без ID</a></div></div></div>',
    );
    assert.equal(broken.threads.length, 0);
    assert.match(broken.warnings[0] ?? "", /не удалось определить ID/);
  });

  it("пустой раздел — не ошибка разметки: предупреждения нет, раздел помечен пустым", () => {
    const noThreads = adapter.parseListing(
      '<div class="block block--forumThreads"><div class="structItemContainer"><div class="structItemContainer-group js-threadList"></div></div></div>',
    );
    assert.equal(noThreads.threads.length, 0);
    assert.deepEqual(noThreads.warnings, []);
    assert.equal(noThreads.empty, true);

    const notice = adapter.parseListing('<div class="block-body"><div class="blockMessage">В этом разделе пока нет тем.</div></div>');
    assert.deepEqual(notice.warnings, []);
    assert.equal(notice.empty, true);

    const onlySticky = adapter.parseListing('<div class="structItemContainer-group structItemContainer-group--sticky"></div>');
    assert.deepEqual(onlySticky.warnings, []);
  });

  it("страница без признаков раздела — предупреждение о разметке сохраняется", () => {
    const foreign = adapter.parseListing("<html><body><div class='something-else'>Техработы</div></body></html>");
    assert.equal(foreign.empty, false);
    assert.equal(foreign.warnings.length, 1);
    assert.match(foreign.warnings[0] ?? "", /изменилась разметка форума/);
  });
});

describe("XenForoAdapter — страница темы", () => {
  const html = fixture("thread-page.html");

  it("разбирает сообщения с ID, автором, датой и номером", () => {
    const page = adapter.parseThreadPage(html);
    assert.deepEqual(page.warnings, []);
    assert.equal(page.posts.length, 4);
    assert.equal(page.externalId, "3405717");
    assert.equal(page.prefix, "Рассмотрено");
    assert.equal(page.title, "Исковое заявление №FC258");

    const first = page.posts[0];
    assert.equal(first?.externalId, "9967551");
    assert.equal(first?.authorName, "theunique");
    assert.equal(first?.authorExternalId, "618180");
    assert.equal(first?.postNumber, 1);
    assert.equal(first?.isFirstPost, true);
    assert.equal(
      first?.url,
      "https://forum.gta5rp.com/threads/iskovoye-zayavleniye-nofc258.3405717/post-9967551",
    );
    assert.equal(first?.postedAt.toISOString(), "2026-06-07T15:12:31.000Z");
    assert.match(first?.content ?? "", /ИСТЕЦ/);
  });

  it("собирает имена вложений — на этом форуме документы публикуют картинками", () => {
    const page = adapter.parseThreadPage(html);
    const inline = page.posts.find((p) => p.externalId === "9967790");
    assert.deepEqual(
      inline?.attachments.map((a) => a.name),
      ["Принятие к производству.png"],
    );
    assert.equal(
      inline?.attachments[0]?.url,
      "https://forum.gta5rp.com/attachments/prinyatiye-k-proizvodstvu-png.3151514/",
    );

    const attached = page.posts.find((p) => p.externalId === "9968672");
    assert.deepEqual(
      attached?.attachments.map((a) => a.name),
      ["Резолютивка по уголовке.png"],
    );
  });

  it("выбрасывает цитаты из текста, чтобы не ломать классификацию", () => {
    const page = adapter.parseThreadPage(html);
    const motion = page.posts.find((p) => p.externalId === "9968244");
    assert.ok(!motion?.content.includes("Цитата другого сообщения"));
    assert.match(motion?.content ?? "", /ходатайство/i);
  });
});

describe("Реестр адаптеров", () => {
  it("адаптер по умолчанию из схемы БД существует в реестре", () => {
    const schema = readFileSync(
      join(__dirname, "..", "..", "db", "prisma", "schema.prisma"),
      "utf8",
    );
    const match = /adapter\s+String\s+@default\("([^"]+)"\)/.exec(schema);

    assert.ok(match, "в схеме не найдено значение адаптера по умолчанию");
    assert.ok(
      availableAdapters().includes(match[1]!),
      `адаптер «${match[1]}» отсутствует в реестре: ${availableAdapters().join(", ")}`,
    );
  });

  it("неизвестный адаптер отвергается с понятным сообщением", async () => {
    const { createAdapter } = await import("../src/adapters/registry.js");
    assert.throws(
      () =>
        createAdapter({
          adapter: "не-существует",
          baseUrl: "https://example.com",
          http: {
            timeoutMs: 1_000,
            maxRetries: 0,
            retryBaseDelayMs: 1,
            userAgent: "test",
            minRequestIntervalMs: 0,
          },
        }),
      /Неизвестный адаптер/,
    );
  });
});
