import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { disconnectPrisma, getPrisma } from "@court/db";
import { SessionService } from "../src/auth/session";
import { SESSION_COOKIE } from "../src/auth/cookies";
import type { AppContext } from "../src/context";
import { buildServer } from "../src/server";

const DATABASE_URL = process.env.TEST_DATABASE_URL;

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as unknown as import("@court/shared").Logger;
const discordId = () => `7${Array.from(randomBytes(17), (b) => b % 10).join("")}`;
const WEBHOOK = `https://discord.com/api/webhooks/${discordId()}/${"a".repeat(40)}`;
// PNG 1×1.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

describe("Формы: панель и публичная страница", { skip: DATABASE_URL ? false : "нужна TEST_DATABASE_URL (PostgreSQL)" }, () => {
  let prisma: ReturnType<typeof getPrisma>;
  let app: Awaited<ReturnType<typeof buildServer>>;
  let admin = "";
  let filler = "";
  let banned = "";
  const serverA = randomUUID();
  const serverB = randomUUID();
  const guildA = discordId();
  const textChannel = discordId();
  const forumChannel = discordId();
  const foreignChannel = discordId();
  const ids = { developer: discordId(), filler: discordId(), banned: discordId() };
  const slug = `test-form-${randomBytes(4).toString("hex")}`;

  const sent: { via: string; address: string; thread?: string; content?: string }[] = [];
  let forumFails = false;
  const ok = (messageId: string, threadId: string | null = null) => ({ ok: true, messageId, threadId, retryable: false, error: null });
  const delivery = {
    send: async (channelId: string, _embed: unknown, content?: string) => {
      sent.push({ via: "send", address: channelId, content });
      return ok("m-text");
    },
    sendToForum: async (channelId: string, thread: string, _embed: unknown, content?: string) => {
      sent.push({ via: "forum", address: channelId, thread, content });
      return forumFails ? { ok: false, messageId: null, retryable: false, error: "discord:50013" } : ok("m-forum", "thread-1");
    },
    sendToWebhook: async (url: string, _embed: unknown, content?: string, thread?: string) => {
      sent.push({ via: "webhook", address: url, thread, content });
      return ok("m-hook");
    },
  } as unknown as AppContext["delivery"];

  const env = {
    isProduction: false,
    corsOrigins: [],
    PUBLIC_WEB_URL: "https://panel.example",
    SESSION_SECRET: "x".repeat(32),
    SESSION_TTL_HOURS: 720,
    systemAdminDiscordIds: [ids.developer],
    DISCORD_CLIENT_ID: "app",
    sessionCookie: { secure: false, sameSite: "lax" as const },
  } as unknown as AppContext["env"];

  const base = (serverId = serverA) => `/api/servers/${serverId}/forms`;
  const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown, cookie: string | null = admin) =>
    app.inject({ method, url, ...(cookie ? { headers: { cookie } } : {}), ...(payload === undefined ? {} : { payload: payload as object }) });

  const settled = async (formId: string) => {
    for (let i = 0; i < 40; i++) {
      const pending = await prisma.formResponse.count({ where: { formId, deliveryStatus: "PENDING" } });
      if (pending === 0) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.fail("доставка ответа не завершилась");
  };

  let formId = "";
  const fields = [
    { id: "info_rules", type: "info", label: "Перед заполнением", description: "Ответы видит руководство.", required: false, options: [] },
    { id: "q_name001", type: "short", label: "Ваше имя", description: "", required: true, options: [] },
    { id: "q_role001", type: "select", label: "Должность", description: "", required: true, options: ["Судья", "Секретарь"] },
    { id: "q_days001", type: "multiselect", label: "Дни", description: "", required: false, options: ["Пн", "Вт"] },
    { id: "q_count01", type: "number", label: "Сколько дел", description: "", required: false, options: [] },
    { id: "q_photo01", type: "image", label: "Скриншот", description: "", required: false, options: [] },
  ];

  before(async () => {
    prisma = getPrisma(DATABASE_URL!);
    await prisma.server.create({ data: { id: serverA, discordGuildId: guildA, name: "Окружение A", isActive: true } });
    await prisma.server.create({ data: { id: serverB, discordGuildId: discordId(), name: "Окружение B", isActive: true } });
    const sessions = new SessionService(prisma, 720);
    const login = async (discordUserId: string, username: string) => {
      const user = await prisma.user.create({ data: { discordUserId, username } });
      return `${SESSION_COOKIE}=${await sessions.create(user.id, {})}`;
    };
    admin = await login(ids.developer, "dev");
    filler = await login(ids.filler, "filler");
    banned = await login(ids.banned, "banned");

    app = await buildServer({
      prisma,
      env,
      logger: silent,
      sessions,
      delivery,
      oauth: {} as AppContext["oauth"],
      sync: {} as AppContext["sync"],
      cases: {} as AppContext["cases"],
      approvals: {} as AppContext["approvals"],
      messenger: {} as AppContext["messenger"],
      recovery: {} as AppContext["recovery"],
      discord: {
        directory: async (guildId: string) =>
          guildId === guildA
            ? {
                categories: [],
                roles: [],
                channels: [
                  { id: textChannel, name: "ответы", category: null, isForum: false },
                  { id: forumChannel, name: "заявки", category: null, isForum: true },
                ],
              }
            : { categories: [], roles: [], channels: [] },
        channelGuildId: async () => null,
      } as unknown as AppContext["discord"],
      journal: { info: () => undefined, warn: () => undefined, error: () => undefined } as unknown as AppContext["journal"],
    });
  });

  after(async () => {
    await app?.close();
    await prisma.server.deleteMany({ where: { id: { in: [serverA, serverB] } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { discordUserId: { in: Object.values(ids) } } }).catch(() => undefined);
    await disconnectPrisma();
  });

  it("без сессии панель форм закрыта", async () => {
    assert.equal((await call("GET", base(), undefined, null)).statusCode, 401);
    assert.equal((await call("GET", base(), undefined, filler)).statusCode, 403);
  });

  it("создание: проверяются адрес и каналы, вебхук заменяет канал", async () => {
    assert.equal((await call("POST", base(), { title: "Заявка", slug: "Плохой адрес" })).statusCode, 400);
    assert.equal((await call("POST", base(), { title: "Заявка", slug, notifyChannelId: foreignChannel })).statusCode, 400, "чужой канал");
    assert.equal((await call("POST", base(), { title: "Заявка", slug, forumChannelId: textChannel })).statusCode, 400, "не форум");

    const created = await call("POST", base(), {
      title: "Заявка",
      slug,
      notifyChannelId: textChannel,
      notifyWebhookUrl: WEBHOOK,
      notifyMentions: [`role:${discordId()}`],
      notifyText: "Новый ответ",
      forumChannelId: forumChannel,
      forumMentions: [`role:${ids.banned}`],
    });
    assert.equal(created.statusCode, 201);
    const form = created.json();
    formId = form.id;
    assert.equal(form.notifyChannelId, null);
    assert.deepEqual(form.notifyMentions, []);
    assert.equal(form.notifyWebhookUrl, WEBHOOK);
    assert.equal(form.forumChannelId, forumChannel);
    assert.equal(form.allowAnonymous, false);
    assert.deepEqual(form.fields, []);

    const duplicate = await call("POST", base(), { title: "Вторая", slug });
    assert.equal(duplicate.statusCode, 409);
    assert.equal(duplicate.json().error, "FORM_SLUG_TAKEN");

    const log = await prisma.auditLog.findFirst({ where: { serverId: serverA, action: "FORM_CREATED", entityId: formId } });
    assert.ok(log, "создание записано в журнал");
    assert.ok(!JSON.stringify(log.after).includes(WEBHOOK), "ссылка вебхука в журнал не попадает");
  });

  it("форма одного окружения не видна из другого", async () => {
    assert.equal((await call("GET", `${base(serverB)}/${formId}`)).statusCode, 404);
    assert.equal((await call("PUT", `${base(serverB)}/${formId}/fields`, { fields })).statusCode, 404);
    assert.deepEqual((await call("GET", base(serverB))).json(), []);
  });

  it("вопросы сохраняются целиком, неверная структура отклоняется", async () => {
    const broken = await call("PUT", `${base()}/${formId}/fields`, { fields: [{ ...fields[2], options: [] }] });
    assert.equal(broken.statusCode, 400);

    const saved = await call("PUT", `${base()}/${formId}/fields`, { fields });
    assert.equal(saved.statusCode, 200);
    assert.deepEqual(saved.json().fields.map((f: { id: string }) => f.id), fields.map((f) => f.id));

    const list = (await call("GET", base())).json();
    assert.equal(list.length, 1);
    assert.equal(list[0].questionCount, 5);
    assert.equal(list[0].notify, "webhook");
    assert.equal(list[0].forum, "bot");
  });

  it("автосохранение: вопросов может быть сколько угодно, правки подряд — одна запись в журнале", async () => {
    const many = Array.from({ length: 150 }, (_, index) => ({ id: `q_many_${index}`, type: "short", label: `Вопрос ${index}`, description: "", required: false, options: [] }));
    assert.equal((await call("PUT", `${base()}/${formId}/fields`, { fields: many })).statusCode, 200);
    assert.equal((await call("PUT", `${base()}/${formId}/fields`, { fields })).statusCode, 200);
    assert.equal(await prisma.auditLog.count({ where: { serverId: serverA, entityId: formId, action: "FORM_FIELDS_UPDATED" } }), 1);
  });

  it("удалённая форма восстанавливается из журнала без ответов, вебхук в журнале не виден", async () => {
    const restoredSlug = `restore-${randomBytes(4).toString("hex")}`;
    const created = (await call("POST", base(), { title: "Для восстановления", slug: restoredSlug, forumWebhookUrl: WEBHOOK })).json();
    assert.equal((await call("PUT", `${base()}/${created.id}/fields`, { fields })).statusCode, 200);
    await prisma.formResponse.create({ data: { formId: created.id, answers: [] } });

    assert.equal((await call("DELETE", `${base()}/${created.id}`)).statusCode, 200);
    const journal = (await call("GET", `/api/servers/${serverA}/audit?action=FORM_DELETED`)).json();
    const entry = journal.items.find((item: { entityId: string }) => item.entityId === created.id);
    assert.equal(entry.restore.available, true);
    assert.ok(!JSON.stringify(entry).includes(WEBHOOK), "ссылка вебхука в журнале не показывается");

    const restored = await call("POST", `/api/servers/${serverA}/audit/${entry.id}/restore`);
    assert.equal(restored.statusCode, 200);
    const form = (await call("GET", `${base()}/${created.id}`)).json();
    assert.equal(form.slug, restoredSlug);
    assert.equal(form.forumWebhookUrl, WEBHOOK);
    assert.equal(form.fields.length, fields.length);
    assert.equal(form.responseCount, 0, "ответы не возвращаются");
    assert.equal((await call("POST", `/api/servers/${serverA}/audit/${entry.id}/restore`)).statusCode, 409, "второй раз вернуть нельзя");

    assert.equal((await call("DELETE", `${base()}/${created.id}`)).statusCode, 200);
    await call("POST", base(), { title: "Занял адрес", slug: restoredSlug });
    const again = (await call("GET", `/api/servers/${serverA}/audit?action=FORM_DELETED`)).json().items[0];
    assert.equal(again.restore.available, false);
    assert.match(again.restore.reason, /Адрес формы уже занят/);
  });

  it("удаление ответа видно только в журнале разработчика", async () => {
    const response = await prisma.formResponse.create({ data: { formId, answers: [] }, select: { id: true } });
    assert.equal((await call("DELETE", `${base()}/${formId}/responses/${response.id}`)).statusCode, 200);
    const panel = (await call("GET", `/api/servers/${serverA}/audit?action=FORM_RESPONSE_DELETED`)).json();
    assert.equal(panel.total, 0);
    const developer = (await call("GET", `/api/dev/audit?action=FORM_RESPONSE_DELETED&serverId=${serverA}`)).json();
    assert.equal(developer.total, 1);
  });

  it("без входа форма закрыта и вопросы не раскрываются", async () => {
    const page = (await call("GET", `/api/public/forms/${slug}`, undefined, null)).json();
    assert.equal(page.state, "auth_required");
    assert.deepEqual(page.fields, []);
    assert.equal(page.viewer, null);

    const refused = await call("POST", `/api/public/forms/${slug}/responses`, { answers: { q_name001: "Имя", q_role001: "Судья" } }, null);
    assert.equal(refused.statusCode, 401);
    assert.equal((await call("POST", `/api/public/forms/${slug}/uploads`, { data: PNG }, null)).statusCode, 401);
    assert.equal((await call("GET", "/api/public/forms/no-such-form", undefined, null)).statusCode, 404);
  });

  it("ответ с изображением сохраняется и уходит в канал и форум", async () => {
    const page = (await call("GET", `/api/public/forms/${slug}`, undefined, filler)).json();
    assert.equal(page.state, "open");
    assert.equal(page.fields.length, fields.length);
    assert.equal(page.viewer.username, "filler");

    const invalid = await call("POST", `/api/public/forms/${slug}/responses`, { answers: { q_role001: "Прокурор", q_count01: "много" } }, filler);
    assert.equal(invalid.statusCode, 400);
    assert.deepEqual(Object.keys(invalid.json().details).sort(), ["q_count01", "q_name001", "q_role001"]);

    assert.equal((await call("POST", `/api/public/forms/${slug}/uploads`, { data: Buffer.from("<svg onload=alert(1)>").toString("base64") }, filler)).statusCode, 400);
    const upload = await call("POST", `/api/public/forms/${slug}/uploads`, { data: `data:image/png;base64,${PNG}` }, filler);
    assert.equal(upload.statusCode, 201);
    const uploadId = upload.json().id as string;

    const answers = { q_name001: " Odin Shine ", q_role001: "Судья", q_days001: ["Вт", "Пн"], q_count01: "12", q_photo01: uploadId, чужое: "x" };
    const submitted = await call("POST", `/api/public/forms/${slug}/responses`, { answers }, filler);
    assert.equal(submitted.statusCode, 201);
    await settled(formId);

    const image = await call("GET", `/api/public/form-uploads/${uploadId}`, undefined, null);
    assert.equal(image.statusCode, 200);
    assert.equal(image.headers["content-type"], "image/png");
    assert.equal(image.headers["x-content-type-options"], "nosniff");

    // То же изображение ко второму ответу не прикрепить.
    const reused = await call("POST", `/api/public/forms/${slug}/responses`, { answers }, filler);
    assert.equal(reused.statusCode, 400);

    const responses = (await call("GET", `${base()}/${formId}/responses`)).json();
    assert.equal(responses.total, 1);
    const [item] = responses.items;
    assert.equal(item.author.username, "filler");
    assert.equal(item.author.discordUserId, ids.filler);
    assert.equal(item.deliveryStatus, "SENT");
    assert.deepEqual(
      item.answers.map((a: { fieldId: string; value: unknown }) => [a.fieldId, a.value]),
      [
        ["q_name001", "Odin Shine"],
        ["q_role001", "Судья"],
        ["q_days001", ["Пн", "Вт"]],
        ["q_count01", 12],
        ["q_photo01", uploadId],
      ],
    );

    const hook = sent.find((s) => s.via === "webhook");
    assert.equal(hook?.address, WEBHOOK);
    assert.equal(hook?.thread, undefined, "в канал — без названия публикации");
    assert.equal(hook?.content, "Новый ответ");
    const forum = sent.find((s) => s.via === "forum");
    assert.equal(forum?.address, forumChannel);
    assert.equal(forum?.thread, "Заявка — filler");
    assert.equal(forum?.content, `<@&${ids.banned}>`);

    const single = await call("GET", `${base()}/${formId}/responses/${item.id}`);
    assert.equal(single.json().id, item.id);
    assert.equal((await call("GET", `${base(serverB)}/${formId}/responses/${item.id}`)).statusCode, 404);
  });

  it("недоставленный ответ остаётся в панели и отправляется повторно только туда, куда не дошёл", async () => {
    forumFails = true;
    sent.length = 0;
    assert.equal((await call("POST", `/api/public/forms/${slug}/responses`, { answers: { q_name001: "Второй", q_role001: "Секретарь" } }, filler)).statusCode, 201);
    await settled(formId);

    const failed = (await call("GET", `${base()}/${formId}/responses`)).json().items[0];
    assert.equal(failed.deliveryStatus, "FAILED");
    assert.match(failed.deliveryError, /Форум: боту не хватает прав/);

    forumFails = false;
    sent.length = 0;
    const resent = await call("POST", `${base()}/${formId}/responses/${failed.id}/resend`);
    assert.equal(resent.json().ok, true);
    assert.deepEqual(sent.map((s) => s.via), ["forum"]);
  });

  it("чёрный список и заполнение без авторизации", async () => {
    const patched = await call("PATCH", `${base()}/${formId}`, { blockedDiscordIds: [ids.banned, ids.banned], notifyWebhookUrl: null, forumChannelId: null });
    assert.equal(patched.statusCode, 200);
    assert.deepEqual(patched.json().blockedUsers.map((u: { discordUserId: string; username: string }) => [u.discordUserId, u.username]), [[ids.banned, "banned"]]);

    assert.equal((await call("GET", `/api/public/forms/${slug}`, undefined, banned)).json().state, "blocked");
    assert.equal((await call("POST", `/api/public/forms/${slug}/responses`, { answers: { q_name001: "Я", q_role001: "Судья" } }, banned)).statusCode, 403);

    assert.equal((await call("PATCH", `${base()}/${formId}`, { allowAnonymous: true })).statusCode, 200);
    assert.equal((await call("GET", `/api/public/forms/${slug}`, undefined, null)).json().state, "open");
    sent.length = 0;
    const anonymous = await call("POST", `/api/public/forms/${slug}/responses`, { answers: { q_name001: "Гость", q_role001: "Судья" } }, null);
    assert.equal(anonymous.statusCode, 201);

    const latest = (await call("GET", `${base()}/${formId}/responses`)).json();
    assert.equal(latest.total, 3);
    assert.equal(latest.items[0].author, null);
    assert.equal(latest.items[0].deliveryStatus, "NONE");
    assert.equal(sent.length, 0, "отправка в Discord выключена");
  });

  it("смена адреса и удаление", async () => {
    const renamed = `${slug}-new`;
    assert.equal((await call("PATCH", `${base()}/${formId}`, { slug: renamed, title: "Заявка 2" })).statusCode, 200);
    assert.equal((await call("GET", `/api/public/forms/${slug}`, undefined, null)).statusCode, 404);
    assert.equal((await call("GET", `/api/public/forms/${renamed}`, undefined, null)).json().title, "Заявка 2");

    const first = (await call("GET", `${base()}/${formId}/responses`)).json().items.at(-1);
    assert.equal((await call("DELETE", `${base()}/${formId}/responses/${first.id}`)).statusCode, 200);
    assert.equal(await prisma.formUpload.count({ where: { formId } }), 0, "изображения удалённого ответа убраны");

    assert.equal((await call("DELETE", `${base()}/${formId}`)).statusCode, 200);
    assert.equal((await call("GET", `/api/public/forms/${renamed}`, undefined, null)).statusCode, 404);
    assert.equal(await prisma.formResponse.count({ where: { formId } }), 0);
  });
});
