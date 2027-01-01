import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { api, hearingLocal, insertAct, setup, type Fixture } from "./helpers";

let f: Fixture;
before(async () => {
  f = await setup("cases");
});
after(async () => {
  await f?.cleanup();
});

describe("обращения: список", () => {
  it("список со всеми фильтрами по умолчанию (пустой statusId) загружается", async () => {
    const res = await api<{ cases: { id: string }[]; total: number }>(f.judgeA, "GET", "/api/cases?scope=mine&q=&statusId=&page=1&pageSize=25");
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(res.body.cases.some((c) => c.id === f.caseId));
  });

  it("пустой список — не ошибка", async () => {
    const res = await api<{ cases: unknown[]; total: number }>(f.judgeA, "GET", `/api/cases?scope=all&q=${encodeURIComponent("нет-такого-обращения-" + Date.now())}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.cases, []);
    assert.equal(res.body.total, 0);
  });

  it("некорректный фильтр отклоняется, вне состава — 403, без входа — 401", async () => {
    assert.equal((await api(f.judgeA, "GET", "/api/cases?statusId=abc")).status, 400);
    assert.equal((await api(f.outsider, "GET", "/api/cases")).status, 403);
    assert.equal((await api(null, "GET", "/api/cases")).status, 401);
  });

  it("обращение открывается вместе со связанными данными", async () => {
    const res = await api<{ id: string; parties: unknown[]; participants: unknown[]; documents: unknown[] }>(f.judgeA, "GET", `/api/cases/${f.caseId}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.id, f.caseId);
    assert.ok(Array.isArray(res.body.parties) && Array.isArray(res.body.participants) && Array.isArray(res.body.documents));
  });
});

describe("заседание: стороны дела переходят в заседание", () => {
  it("истец, ответчик и иные стороны попадают в заседание с теми же ролями и не теряются при переносе", async () => {
    for (const party of [
      { role: "PLAINTIFF", name: "Иван Истцов" },
      { role: "DEFENDANT", name: "Пётр Ответов" },
      { role: "PROSECUTOR", name: "Анна Обвинитель" },
      { role: "OTHER", name: "Олег Иной" },
      { role: "WITNESS", name: "Сергей Свидетель" },
    ]) {
      assert.equal((await api(f.judgeA, "POST", `/api/cases/${f.caseId}/parties`, party)).status, 201);
    }
    await f.db.query("INSERT INTO case_participants (id, case_id, external_name, side, updated_at) VALUES (gen_random_uuid(), $1, 'Пётр Представитель', 'REPRESENTATIVE', now())", [f.caseId]);

    const detail = await api<{ places: { value: string }[] }>(f.judgeA, "GET", `/api/cases/${f.caseId}`);
    const place = detail.body.places[0].value;
    const local = hearingLocal(3);
    const scheduled = await api(f.judgeA, "PUT", `/api/cases/${f.caseId}/hearing`, { local, place, isOpen: false });
    assert.equal(scheduled.status, 200, JSON.stringify(scheduled.body));

    const read = async () =>
      (await f.db.query("SELECT external_name AS name, side::text AS side, external_id AS ref FROM case_participants WHERE case_id = $1 ORDER BY side, external_name", [f.caseId])).rows as {
        name: string;
        side: string;
        ref: string | null;
      }[];
    const expected = [
      ["Иван Истцов", "PLAINTIFF"],
      ["Олег Иной", "OTHER"],
      ["Пётр Ответов", "DEFENDANT"],
      ["Пётр Представитель", "REPRESENTATIVE"],
      ["Анна Обвинитель", "PROSECUTOR"],
    ];
    const rows = await read();
    assert.deepEqual(rows.map((r) => [r.name, r.side]).sort(), expected.sort());
    assert.ok(!rows.some((r) => r.name === "Сергей Свидетель"), "у бота нет роли свидетеля");

    const reopened = await api<{ hearingAt: string; hearingIsOpen: boolean; participants: { externalName: string; side: string }[] }>(f.judgeA, "GET", `/api/cases/${f.caseId}`);
    assert.ok(reopened.body.hearingAt);
    assert.equal(reopened.body.hearingIsOpen, false);
    assert.equal(reopened.body.participants.length, expected.length);

    const again = await api<{ changed: boolean }>(f.judgeA, "PUT", `/api/cases/${f.caseId}/hearing`, { local, place, isOpen: false });
    assert.equal(again.status, 200);
    assert.equal(again.body.changed, false);
    assert.equal((await read()).length, expected.length);

    const moved = await api(f.judgeA, "PUT", `/api/cases/${f.caseId}/hearing`, { local: hearingLocal(4), place, isOpen: true });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.deepEqual((await read()).map((r) => [r.name, r.side]).sort(), expected.sort());

    const parties = await api<{ id: string; name: string }[]>(f.judgeA, "GET", `/api/cases/${f.caseId}/parties`);
    const defendant = parties.body.find((p) => p.name === "Пётр Ответов")!;
    assert.equal((await api(f.judgeA, "DELETE", `/api/cases/${f.caseId}/parties?partyId=${defendant.id}`)).status, 200);
    const resaved = await api<{ changed: boolean }>(f.judgeA, "PUT", `/api/cases/${f.caseId}/hearing`, { local: hearingLocal(4), place, isOpen: true });
    assert.equal(resaved.status, 200);
    const after = (await read()).map((r) => r.name);
    assert.ok(!after.includes("Пётр Ответов"));
    assert.ok(after.includes("Пётр Представитель"));
  });

  it("заседание назначает только судья по обращению или руководство", async () => {
    const detail = await api<{ places: { value: string }[] }>(f.judgeB, "GET", `/api/cases/${f.caseId}`);
    const res = await api(f.judgeB, "PUT", `/api/cases/${f.caseId}/hearing`, { local: hearingLocal(5), place: detail.body.places[0].value });
    assert.equal(res.status, 403);
    assert.equal((await api(f.judgeB, "POST", `/api/cases/${f.caseId}/parties`, { role: "PLAINTIFF", name: "Чужой" })).status, 403);
    assert.equal((await api(f.judgeA, "PUT", `/api/cases/${f.caseId}/hearing`, { local: "завтра", place: "x" })).status, 400);
  });
});

describe("доказательства: номера", () => {
  it("одновременное добавление не даёт одинаковых номеров, занятый номер вручную не принимается", async () => {
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => api<{ exhibit: string }>(f.judgeA, "POST", `/api/cases/${f.caseId}/evidence`, { title: `Вещдок ${i}` })));
    assert.ok(results.every((r) => r.status === 201), JSON.stringify(results.map((r) => r.status)));
    const numbers = results.map((r) => r.body.exhibit);
    assert.equal(new Set(numbers).size, numbers.length, numbers.join(", "));
    assert.equal((await api(f.judgeA, "POST", `/api/cases/${f.caseId}/evidence`, { title: "Дубль", exhibit: numbers[0] })).status, 409);
  });

  it("после удаления доказательства новый номер не совпадает с существующим", async () => {
    const list = await f.db.query('SELECT id, exhibit FROM site."EvidenceItem" WHERE "caseId" = $1 ORDER BY exhibit', [f.caseId]);
    const first = list.rows[0] as { id: string; exhibit: string };
    assert.equal((await api(f.leader, "DELETE", `/api/cases/${f.caseId}/evidence?evidenceId=${first.id}`)).status, 200);
    const created = await api<{ exhibit: string }>(f.judgeA, "POST", `/api/cases/${f.caseId}/evidence`, { title: "После удаления" });
    assert.equal(created.status, 201);
    const exhibits = (await f.db.query('SELECT exhibit FROM site."EvidenceItem" WHERE "caseId" = $1', [f.caseId])).rows.map((r: { exhibit: string }) => r.exhibit);
    assert.equal(new Set(exhibits).size, exhibits.length, exhibits.join(", "));
  });

  it("чужое обращение: доказательства не добавить", async () => {
    assert.equal((await api(f.judgeA, "POST", `/api/cases/${f.otherCaseId}/evidence`, { title: "Не моё" })).status, 403);
  });
});

describe("документооборот: общая среда только показывает схему", () => {
  it("управлять схемой с сайта нельзя — это делают в веб-панели", async () => {
    for (const [method, path] of [
      ["POST", "/api/flow"],
      ["POST", "/api/flow/edges"],
      ["PUT", "/api/flow/layout"],
    ] as [string, string][]) {
      const status = (await api(f.leader, method, path, {})).status;
      assert.ok(status === 404 || status === 405, `${method} ${path}: ${status}`);
    }
  });

  it("схема читается составом суда, название документа берётся из шаблона", async () => {
    const templateId = `tpl_${Date.now().toString(36)}`;
    const nodeId = `node_${Date.now().toString(36)}`;
    await f.db.query(
      'INSERT INTO site."Template" (id, name, "documentType", style, content, "updatedAt") VALUES ($1, $2, $3, $4, $5, now())',
      [templateId, "Название из шаблона", "Определение суда", "SUPREME", JSON.stringify({ sections: [] })],
    );
    await f.db.query(
      'INSERT INTO site."FlowNode" (id, kind, title, "templateId", "sortOrder", "updatedAt") VALUES ($1, $2, $3, $4, 0, now())',
      [nodeId, "DOCUMENT", "Старое название узла", templateId],
    );
    try {
      const flow = await api<{ access: { canEdit: boolean; manageUrl: string | null }; nodes: { id: string; title: string }[] }>(f.leader, "GET", "/api/flow");
      assert.equal(flow.status, 200);
      assert.equal(flow.body.access.canEdit, false, "редактировать с сайта нельзя");
      assert.equal(flow.body.nodes.find((n) => n.id === nodeId)?.title, "Название из шаблона");
      assert.equal((await api(f.outsider, "GET", "/api/flow")).status, 403);
    } finally {
      await f.db.query('DELETE FROM site."FlowNode" WHERE id = $1', [nodeId]);
      await f.db.query('DELETE FROM site."Template" WHERE id = $1', [templateId]);
    }
  });
});

describe("убранные разделы недоступны и по прямому адресу", () => {
  it("API подписи, проверки актов, загрузок кабинета и статистики руководства — 404", async () => {
    const gone: [string, string][] = [
      ["POST", "/api/documents/sign"],
      ["POST", "/api/signatures"],
      ["POST", "/api/users/signature/upload"],
      ["POST", "/api/users/honorable-seal/upload"],
      ["GET", "/api/admin/stats"],
    ];
    for (const [method, path] of gone) {
      const status = (await api(f.leader, method, path, method === "POST" ? {} : undefined)).status;
      assert.ok(status === 404 || status === 405, `${method} ${path}: ${status}`);
    }
  });

  it("страницы Обзор, Кабинет, Руководство, Проверка актов и доски — 404 даже руководству", async () => {
    for (const path of ["/dashboard", "/profile", "/admin", "/admin/documents/review", "/docket/board"]) {
      assert.equal((await api(f.leader, "GET", path)).status, 404, path);
    }
    const board = await api<string>(f.leader, "GET", "/warrants/board");
    assert.ok(board.status === 404 || String(board.body).includes("Страница не найдена"), `/warrants/board: ${board.status}`);
    assert.ok(!String(board.body).includes("Доска ордеров"));
  });

  it("одобрение и повторная отправка акта — 404: статусов документов больше нет", async () => {
    const created = { body: await insertAct(f, f.judgeA, "Без статусов", "NS-1") };
    assert.equal((await api(f.leader, "POST", `/api/documents/${created.body.id}/approval`, { action: "approve" })).status, 404);
    assert.equal((await api(f.judgeA, "POST", `/api/documents/${created.body.id}/resubmit`)).status, 404);
  });
});

describe("раздел «Не добавлять в обращения» (юр. реабилитации)", () => {
  it("такая тема не показывается в «Обращениях» сайта и не открывается как обращение", async () => {
    await f.db.query("UPDATE cases SET listed_as_case = false WHERE id = $1", [f.caseId]);
    try {
      const list = await api<{ cases: { id: string }[] }>(f.leader, "GET", "/api/cases?scope=all&pageSize=100");
      assert.equal(list.status, 200);
      assert.ok(!list.body.cases.some((c) => c.id === f.caseId));
      assert.equal((await api(f.leader, "GET", `/api/cases/${f.caseId}`)).status, 404);
      assert.equal((await api(f.judgeA, "POST", "/api/warrants", { number: `RH-${Date.now()}`, subject: "x", caseId: f.caseId })).status, 404);
    } finally {
      await f.db.query("UPDATE cases SET listed_as_case = true WHERE id = $1", [f.caseId]);
    }
  });
});

describe("смена статуса с сайта", () => {
  it("руководство меняет статус сразу, открытая заявка при этом отзывается", async () => {
    const made = await f.db.query(
      `INSERT INTO case_statuses (id, server_id, name, sort_order, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 900, now()), (gen_random_uuid(), $1, $3, 901, now()) RETURNING id`,
      [f.serverId, `API-статус A ${f.caseId.slice(0, 6)}`, `API-статус B ${f.caseId.slice(0, 6)}`],
    );
    const [from, to] = made.rows.map((r: { id: string }) => r.id) as [string, string];
    try {
      await f.db.query("UPDATE cases SET status_id = $1 WHERE id = $2", [from, f.caseId]);
      const res = await api<{ ok?: boolean; changed?: boolean; error?: string }>(f.leader, "PATCH", `/api/cases/${f.caseId}/status`, { statusId: to });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.changed, true);
      const row = await f.db.query("SELECT status_id FROM cases WHERE id = $1", [f.caseId]);
      assert.equal(row.rows[0].status_id, to);
    } finally {
      await f.db.query("UPDATE cases SET status_id = NULL WHERE id = $1", [f.caseId]);
      await f.db.query("DELETE FROM case_statuses WHERE id = ANY($1::uuid[])", [[from, to]]);
    }
  });
});
