import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { moscowDayEnd, moscowDayKey, moscowDayStart, moscowWall, wallString, wallToIso } from "../src/moscow";

describe("московское время панели", () => {
  it("момент → московские часы, независимо от пояса машины", () => {
    const wall = moscowWall("2026-10-14T12:00:00Z");
    assert.equal(wall.getHours(), 15);
    assert.equal(wall.getDate(), 14);
  });

  it("переход суток: 22:30 UTC — уже следующий день в Москве", () => {
    const wall = moscowWall("2026-10-14T22:30:00Z");
    assert.equal(wall.getDate(), 15);
    assert.equal(wall.getHours(), 1);
    assert.equal(moscowDayKey("2026-10-14T22:30:00Z"), "2026-10-15");
  });

  it("настенное время и обратно — тот же момент", () => {
    for (const iso of ["2026-01-01T00:00:00.000Z", "2026-03-29T01:30:00.000Z", "2026-10-25T23:59:00.000Z"]) {
      assert.equal(wallToIso(moscowWall(iso)), iso);
    }
  });

  it("строка без пояса — московские части", () => {
    assert.equal(wallString("2026-10-14T12:05:09Z"), "2026-10-14T15:05:09");
  });

  it("границы суток для фильтров — московская полночь", () => {
    assert.equal(moscowDayStart("2026-10-14"), "2026-10-13T21:00:00.000Z");
    assert.equal(moscowDayEnd("2026-10-14"), "2026-10-14T20:59:59.999Z");
  });
});
