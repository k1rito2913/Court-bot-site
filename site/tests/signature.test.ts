import assert from "node:assert/strict";
import test from "node:test";
import { formatJudgeSignature } from "../lib/signature";

test("первое слово сокращается до инициала, остаток выводится целиком", () => {
  assert.equal(formatJudgeSignature("Kirito Polarized"), "K. Polarized");
  assert.equal(formatJudgeSignature("John Ronald Smith"), "J. Ronald Smith");
  assert.equal(formatJudgeSignature("Анна Мария Иванова-Петрова"), "А. Мария Иванова-Петрова");
});

test("без пробела остаётся только инициал", () => {
  assert.equal(formatJudgeSignature("ApollinariurAquarellejan"), "A.");
  assert.equal(formatJudgeSignature("Kirito"), "K.");
});

test("лишние пробелы, регистр и знаки в начале", () => {
  assert.equal(formatJudgeSignature("   kirito    polarized  "), "K. polarized");
  assert.equal(formatJudgeSignature("«Kirito» Polarized"), "K. Polarized");
  assert.equal(formatJudgeSignature("@nick Name | tag"), "N. Name | tag");
  assert.equal(formatJudgeSignature(""), "");
  assert.equal(formatJudgeSignature(null), "");
});
