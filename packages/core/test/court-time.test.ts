import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { COURT_UTC_OFFSET_MINUTES, courtPartsToUtc, parseCourtMoment, utcToCourtParts } from "../src/court-time";

describe("Время суда (Москва)", () => {
  it("смещение — три часа", () => {
    assert.equal(COURT_UTC_OFFSET_MINUTES, 180);
  });

  it("московское время без пояса → UTC", () => {
    assert.equal(parseCourtMoment("2026-10-20T15:00")?.toISOString(), "2026-10-20T12:00:00.000Z");
    assert.equal(parseCourtMoment("2026-10-20T15:00:30")?.toISOString(), "2026-10-20T12:00:30.000Z");
    assert.equal(parseCourtMoment("2026-10-21T01:30")?.toISOString(), "2026-10-20T22:30:00.000Z");
  });

  it("строка с поясом принимается как есть", () => {
    assert.equal(parseCourtMoment("2026-11-22T12:00:00Z")?.toISOString(), "2026-11-22T12:00:00.000Z");
    assert.equal(parseCourtMoment("2026-11-22T15:00:00+03:00")?.toISOString(), "2026-11-22T12:00:00.000Z");
  });

  it("свободные и несуществующие значения отклоняются", () => {
    for (const raw of ["Oct 25 2026 10:00", "2026-11-21 15:00", "2026-02-31T15:00", "2026-10-20T25:00", "2026-10-20T15:61", ""]) {
      assert.equal(parseCourtMoment(raw), null, raw);
    }
  });

  it("части московского времени туда и обратно", () => {
    const moment = courtPartsToUtc({ year: 2026, month: 12, day: 31, hour: 23, minute: 30 });
    assert.equal(moment?.toISOString(), "2026-12-31T20:30:00.000Z");
    assert.deepEqual(utcToCourtParts(moment!), { year: 2026, month: 12, day: 31, hour: 23, minute: 30, second: 0 });
    assert.equal(courtPartsToUtc({ year: 2026, month: 2, day: 29, hour: 10, minute: 0 }), null, "2026 — не високосный");
  });
});
