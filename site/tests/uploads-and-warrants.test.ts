import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkImageUpload, sniffImageType } from "../lib/image-upload";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { SELECTABLE_COURT_BODIES, canWarrantTransition, effectiveWarrantStatus, isFinalWarrantStatus, warrantSealImage } from "../lib/warrants";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

describe("загрузка изображений: SVG запрещён", () => {
  it("формат определяется по содержимому", () => {
    assert.equal(sniffImageType(PNG), "image/png");
    assert.equal(sniffImageType(JPEG), "image/jpeg");
    assert.equal(sniffImageType(WEBP), "image/webp");
    assert.equal(sniffImageType(SVG), null);
  });

  it("SVG отклоняется по типу, по расширению и по содержимому", () => {
    assert.equal(checkImageUpload({ name: "seal.svg", type: "image/svg+xml" }, SVG).ok, false);
    assert.equal(checkImageUpload({ name: "seal.png", type: "image/svg+xml" }, PNG).ok, false);
    assert.equal(checkImageUpload({ name: "seal.SVG", type: "image/png" }, PNG).ok, false);
    assert.equal(checkImageUpload({ name: "seal.png", type: "image/png" }, SVG).ok, false);
  });

  it("растровые форматы принимаются, тип записывается по содержимому", () => {
    assert.deepEqual(checkImageUpload({ name: "sign.png", type: "image/png" }, PNG), { ok: true, mime: "image/png", ext: "png" });
    assert.deepEqual(checkImageUpload({ name: "sign.jpg", type: "image/jpeg" }, JPEG), { ok: true, mime: "image/jpeg", ext: "jpg" });
    assert.deepEqual(checkImageUpload({ name: "blob", type: "application/octet-stream" }, WEBP), { ok: true, mime: "image/webp", ext: "webp" });
  });

  it("объявленный тип должен совпадать с настоящим", () => {
    assert.equal(checkImageUpload({ name: "sign.png", type: "image/png" }, JPEG).ok, false);
  });
});

describe("статусы ордера", () => {
  it("действующий исполняют, приостанавливают и отзывают", () => {
    for (const to of ["EXECUTED", "SUSPENDED", "REVOKED"]) assert.equal(canWarrantTransition("ACTIVE", to), true);
  });

  it("приостановленный возобновляют или отзывают, но не исполняют", () => {
    assert.equal(canWarrantTransition("SUSPENDED", "ACTIVE"), true);
    assert.equal(canWarrantTransition("SUSPENDED", "REVOKED"), true);
    assert.equal(canWarrantTransition("SUSPENDED", "EXECUTED"), false);
  });

  it("окончательные статусы не меняются, «Срок истёк» вручную не ставится", () => {
    for (const from of ["EXECUTED", "EXPIRED", "REVOKED"]) {
      assert.equal(isFinalWarrantStatus(from), true);
      for (const to of ["ACTIVE", "EXECUTED", "SUSPENDED", "REVOKED", "EXPIRED"]) assert.equal(canWarrantTransition(from, to), false);
    }
    assert.equal(canWarrantTransition("ACTIVE", "EXPIRED"), false);
    assert.equal(canWarrantTransition("UNKNOWN", "ACTIVE"), false);
    assert.equal(isFinalWarrantStatus("ACTIVE"), false);
  });

  it("действующий ордер с прошедшим сроком фактически истёк", () => {
    const now = new Date("2026-09-19T12:00:00Z");
    assert.equal(effectiveWarrantStatus({ status: "ACTIVE", expiresAt: new Date("2026-09-19T11:00:00Z") }, now), "EXPIRED");
    assert.equal(effectiveWarrantStatus({ status: "ACTIVE", expiresAt: new Date("2026-09-19T13:00:00Z") }, now), "ACTIVE");
    assert.equal(effectiveWarrantStatus({ status: "ACTIVE", expiresAt: null }, now), "ACTIVE");
    assert.equal(effectiveWarrantStatus({ status: "SUSPENDED", expiresAt: new Date("2026-09-19T11:00:00Z") }, now), "SUSPENDED");
  });
});

describe("печать на бланке ордера", () => {
  it("меняется вместе с судом, выдавшим ордер", () => {
    assert.equal(warrantSealImage("SC"), "supreme-seal.png");
    assert.equal(warrantSealImage("FC"), "federal-seal.png");
    assert.equal(warrantSealImage("AC"), "appeal-seal.png");
  });

  it("неизвестный суд и кассационный (пока без печати) — печать Верховного суда", () => {
    assert.equal(warrantSealImage("CC"), "supreme-seal.png");
    assert.equal(warrantSealImage(null), "supreme-seal.png");
    assert.equal(warrantSealImage("DJ"), "supreme-seal.png");
  });

  it("у каждого суда, который можно выбрать, файл печати существует", () => {
    for (const body of SELECTABLE_COURT_BODIES) {
      assert.ok(existsSync(join(import.meta.dirname, "..", "public", "assets", warrantSealImage(body.id))), body.id);
    }
  });
});
