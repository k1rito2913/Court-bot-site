import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { honorableSealSrc, isHonorableRole, isHonorableUser, roleLabel } from "../lib/roles";
import {
  canUseDocumentStyle,
  defaultStyleForRole,
  isAppealStyle,
  isFederalStyle,
  isOpinionStyle,
  normalizeDocumentStyle,
  sealAssetSrc,
  stylesForRole,
} from "../lib/document-styles";
import { normalizeWarrantType, warrantBodyFromRole, warrantKind, warrantTypeLabel } from "../lib/warrants";

describe("honorable role", () => {
  it("is assigned only as HONORABLE", () => {
    assert.equal(isHonorableRole("HONORABLE"), true);
    assert.equal(isHonorableRole("JUDGE"), false);
    assert.equal(roleLabel("HONORABLE"), "Достопочтенный");
    assert.equal(roleLabel("FEDERAL_JUDGE"), "Федеральный судья");
    assert.equal(roleLabel("SUPREME_JUDGE"), "Верховный судья");
  });

  it("can be granted as a status on any job role", () => {
    assert.equal(isHonorableUser({ role: "FEDERAL_JUDGE", honorable: true }), true);
    assert.equal(isHonorableUser({ role: "ADMIN", honorable: false }), false);
  });

  it("uses a dedicated gold seal by default", () => {
    assert.equal(honorableSealSrc(null), "/assets/honorable-seal.svg");
  });
});

describe("style access by role", () => {
  it("limits Federal Judge to federal styles only", { todo: "оформления *_OPINION (вариант 2) временно отключены в @court/core/document-styles — тест вернётся вместе с ними" }, () => {
    assert.deepEqual(stylesForRole("FEDERAL_JUDGE"), ["FEDERAL_DECISION", "FEDERAL_OPINION"]);
    assert.equal(canUseDocumentStyle("FEDERAL_JUDGE", "SUPREME"), false);
    assert.equal(canUseDocumentStyle("FEDERAL_JUDGE", "APPEAL_DECISION"), false);
    assert.equal(canUseDocumentStyle("FEDERAL_JUDGE", "FEDERAL_OPINION"), true);
    assert.equal(defaultStyleForRole("FEDERAL_JUDGE"), "FEDERAL_DECISION");
  });

  it("gives Supreme Judge and admin every style", () => {
    assert.equal(canUseDocumentStyle("SUPREME_JUDGE", "APPEAL_OPINION"), true);
    assert.equal(canUseDocumentStyle("ADMIN", "FEDERAL_DECISION"), true);
    assert.equal(canUseDocumentStyle("CHIEF_JUDGE", "SUPREME"), true);
    assert.equal(canUseDocumentStyle("JUDGE", "APPEAL_DECISION"), true);
  });

  it("does not let the honorable flag by itself restrict styles", () => {
    assert.equal(canUseDocumentStyle("FEDERAL_JUDGE", "SUPREME"), false);
    assert.equal(canUseDocumentStyle("JUDGE", "SUPREME"), true);
  });
});

describe("normalizeDocumentStyle", () => {
  it("keeps current court styles", { todo: "оформления *_OPINION (вариант 2) временно отключены в @court/core/document-styles — тест вернётся вместе с ними" }, () => {
    assert.equal(normalizeDocumentStyle("FEDERAL_DECISION"), "FEDERAL_DECISION");
    assert.equal(normalizeDocumentStyle("APPEAL_OPINION"), "APPEAL_OPINION");
  });

  it("maps legacy visual styles to the v1.10 keys", () => {
    assert.equal(normalizeDocumentStyle("CLASSIC"), "SUPREME");
    assert.equal(normalizeDocumentStyle("MODERN"), "FEDERAL_DECISION");
    assert.equal(normalizeDocumentStyle("GOVERNMENT"), "APPEAL_DECISION");
  });

  it("falls back to Supreme Court", () => {
    assert.equal(normalizeDocumentStyle(undefined), "SUPREME");
    assert.equal(normalizeDocumentStyle("UNKNOWN"), "SUPREME");
  });
});

describe("style helpers", () => {
  it("detects federal, appeal and opinion variants", () => {
    assert.equal(isFederalStyle("FEDERAL_OPINION"), true);
    assert.equal(isAppealStyle("APPEAL_DECISION"), true);
    assert.equal(isOpinionStyle("OFFICIAL_OPINION"), true);
    assert.equal(isFederalStyle("SUPREME"), false);
  });

  it("keeps original png seal files", () => {
    assert.equal(sealAssetSrc("supreme-seal.png"), "/assets/supreme-seal.png");
    assert.equal(sealAssetSrc(null), "/assets/supreme-seal.png");
  });
});

describe("warrant statute types", () => {
  it("uses the eight official codes", () => {
    assert.equal(normalizeWarrantType("ARREST"), "AS");
    assert.equal(normalizeWarrantType("FTA"), "DT");
    assert.equal(normalizeWarrantType("search"), "SA");
    assert.equal(warrantKind("RI").defaultHours, 24);
    assert.equal(warrantTypeLabel("AR"), "AR — Access to Raid");
  });

  it("maps issuing body from the judge role", () => {
    assert.equal(warrantBodyFromRole("FEDERAL_JUDGE"), "FC");
    assert.equal(warrantBodyFromRole("SUPREME_JUDGE"), "SC");
    assert.equal(warrantBodyFromRole("PROSECUTOR"), "DJ");
  });
});
