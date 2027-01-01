import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canAuthorizeSpecialWarrant, riForbidden } from "../lib/immunity";
import { MOTION_STATUSES, PENALTY_KINDS, emptySentence, sentenceText } from "../lib/sentence";
import { documentBbcode, warrantBbcode } from "../lib/bbcode";
import { normalizeWarrantType, warrantKind } from "../lib/warrants";

describe("art. 7–8 immunity", () => {
  it("blacklists RI for immune offices", () => {
    assert.equal(riForbidden("JUDGE"), true);
    assert.equal(riForbidden("GOVERNOR"), true);
    assert.equal(riForbidden("FIB_DIRECTOR"), true);
    assert.equal(canAuthorizeSpecialWarrant("RI", "JUDGE", "ADMIN").ok, false);
    assert.equal(canAuthorizeSpecialWarrant("RI", "SENATOR", "PROSECUTOR").ok, true);
  });

  it("enforces the AI/AS issuer matrix", () => {
    assert.equal(canAuthorizeSpecialWarrant("AI", "AG", "PROSECUTOR").ok, false);
    assert.equal(canAuthorizeSpecialWarrant("AI", "AG", "CHIEF_JUDGE").ok, true);
    assert.equal(canAuthorizeSpecialWarrant("AI", "CHIEF_JUSTICE", "PROSECUTOR").ok, true);
    assert.equal(canAuthorizeSpecialWarrant("AI", "CHIEF_JUSTICE", "JUDGE").ok, false);
    assert.equal(canAuthorizeSpecialWarrant("AS", "CHIEF_JUSTICE", "SUPREME_JUDGE").ok, false);
    assert.equal(canAuthorizeSpecialWarrant("AS", "JUDGE", "SUPREME_JUDGE").ok, true);
    assert.equal(canAuthorizeSpecialWarrant("AS", "JUDGE", "PROSECUTOR").ok, false);
    assert.equal(canAuthorizeSpecialWarrant("AS", "PD_CHIEF", "ADMIN").ok, true);
  });

  it("does not block ordinary types", () => {
    assert.equal(canAuthorizeSpecialWarrant("SA", "JUDGE", "POLICE").ok, true);
    assert.equal(canAuthorizeSpecialWarrant("AS", "", "POLICE").ok, true);
  });
});

describe("sentence constructor", () => {
  it("covers the six penalty kinds", () => {
    assert.deepEqual(PENALTY_KINDS.map((item) => item.id), ["PRISON", "FINE", "LABOR", "PROBATION", "LICENSE", "AA"]);
  });

  it("formats a sentence line", () => {
    assert.equal(emptySentence().kind, "PRISON");
    assert.equal(sentenceText({ kind: "FINE", term: "", fine: "5000", extra: "с конфискацией" }), "Штраф · штраф 5000 · с конфискацией");
    assert.equal(sentenceText(null), "");
  });
});

describe("motions", () => {
  it("labels file/resolve statuses", () => {
    assert.equal(MOTION_STATUSES.FILED, "Подано");
    assert.equal(MOTION_STATUSES.GRANTED, "Удовлетворено");
    assert.equal(MOTION_STATUSES.DENIED, "Отказано");
  });
});

describe("bbcode + warrants", () => {
  it("builds warrant and document bbcode", () => {
    const text = warrantBbcode({
      number: "AS-SC-0001",
      type: "AS",
      subject: "John Doe",
      status: "ACTIVE",
      issuedBy: "Суд",
      scope: "обыск автомобиля",
      reason: "ст. 5 УК",
    });
    assert.match(text, /AS-SC-0001/);
    assert.match(text, /Arrest and Search/);
    assert.match(text, /John Doe/);
    assert.doesNotMatch(text, /Территория|Радиус|Орган|Дубликат/);
    assert.match(text, /обыск автомобиля/);
    assert.match(text, /ст\. 5 УК/);
    assert.match(documentBbcode({ title: "Решение", documentNumber: "SA-DOC-2026-0001", caseNumber: "SA-CR-2026-0001" }), /SA-DOC-2026-0001/);
  });

  it("keeps official warrant codes", () => {
    assert.equal(normalizeWarrantType("ARREST"), "AS");
    assert.equal(warrantKind("RI").defaultHours, 24);
  });
});
