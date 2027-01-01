import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  HEARING_MIN_GAP_MINUTES,
  HEARING_MIN_LEAD_HOURS,
  findHearingClash,
  hearingClashProblem,
  hearingLeadTimeProblem,
} from "../src/hearingSchedule";

const at = (iso: string) => new Date(iso);

describe("Правила назначения заседания", () => {
  const now = at("2026-09-15T10:00:00Z");

  it("срок не ближе 12 часов, с часом запаса", () => {
    assert.ok(HEARING_MIN_LEAD_HOURS > 12);
    assert.ok(hearingLeadTimeProblem(at("2026-09-15T22:00:00Z"), now), "ровно 12 часов — рано");
    assert.equal(hearingLeadTimeProblem(at("2026-09-15T23:00:00Z"), now), null);
  });

  it("в одном месте заседания не ближе часа друг к другу", () => {
    assert.equal(HEARING_MIN_GAP_MINUTES, 60);
    const others = [{ caseId: "a", caseTitle: "Иск А", hearingAt: at("2026-09-20T07:00:00Z") }];

    assert.ok(findHearingClash(at("2026-09-20T07:00:00Z"), others), "то же время");
    assert.ok(findHearingClash(at("2026-09-20T07:30:00Z"), others), "через полчаса");
    assert.ok(findHearingClash(at("2026-09-20T06:30:00Z"), others), "за полчаса до");
    assert.equal(findHearingClash(at("2026-09-20T08:00:00Z"), others), null, "через час — можно");
    assert.equal(findHearingClash(at("2026-09-20T06:00:00Z"), others), null, "за час до — можно");
  });

  it("отказ называет место, занятое время и ближайшие свободные", () => {
    const text = hearingClashProblem(
      { caseId: "a", caseTitle: "Иск А", hearingAt: at("2026-09-20T07:00:00Z") },
      "ls_city_hall",
      "Europe/Moscow",
    );
    assert.match(text, /В месте «Капитолий города Лос-Сантос»/);
    assert.match(text, /20\.09\.2026, 10:00/);
    assert.match(text, /11:00/);
  });
});
