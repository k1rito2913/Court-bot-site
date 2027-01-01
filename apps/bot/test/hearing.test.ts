import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  combineHearing,
  formatHearing,
  hearingDateTimeOptions,
  parseHearing,
  splitHearing,
} from "../src/lib/hearing";

describe("Дата заседания", () => {
  it("разбирает формат, в котором её пишут в суде", () => {
    const when = parseHearing("25.12.2026 18:30");
    assert.equal(when?.toISOString(), "2026-12-25T15:30:00.000Z");
  });

  it("обратно превращается в ту же строку", () => {
    assert.equal(formatHearing(parseHearing("01.02.2026 09:05")), "01.02.2026 09:05");
    assert.equal(formatHearing(null), "");
  });

  it("не принимает несуществующие даты", () => {
    assert.equal(parseHearing("31.02.2026 10:00"), null);
    assert.equal(parseHearing("25.12.2026 25:00"), null);
    assert.equal(parseHearing("завтра в пять"), null);
  });
});

describe("Списки выбора заседания", () => {
  const now = new Date("2026-09-10T09:00:00Z");

  it("слоты идут по московскому времени, а не по времени процесса", () => {
    const options = hearingDateTimeOptions(now);

    assert.equal(options[0]!.value, "10.09.2026 12:00");
    assert.equal(options.length, 25, "больше в селект Discord не помещается");
  });

  it("предлагает только рабочее окно 09:00–21:00", () => {
    const options = hearingDateTimeOptions(new Date("2026-09-10T20:40:00Z"));

    assert.equal(options[0]!.value, "11.09.2026 09:00");

    for (const option of options) {
      const hour = Number(option.value.slice(11, 13));
      assert.ok(hour >= 9 && hour <= 21, option.value);
    }
  });

  it("значения списка понимает разбор даты", () => {
    for (const option of hearingDateTimeOptions(now)) {
      assert.notEqual(parseHearing(option.value), null, option.value);
    }
  });

  it("уже назначенное заседание остаётся в списке", () => {
    const options = hearingDateTimeOptions(now, "01.01.2027 10:00");

    assert.equal(options[0]!.value, "01.01.2027 10:00");
    assert.equal(options.length, 25);
  });

  it("выбранное заседание раскладывается обратно на дату и время", () => {
    const when = combineHearing("25.12.2026", "18:30");
    assert.deepEqual(splitHearing(when), { date: "25.12.2026", time: "18:30" });
    assert.deepEqual(splitHearing(null), { date: "", time: "" });
  });
});
