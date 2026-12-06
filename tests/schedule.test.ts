import { describe, it, expect } from "vitest";
import {
  getPacificDateTime,
  resolveSeason,
  resolveTimeOfDay,
  resolveHoliday,
  resolveSchedule,
  selectSceneWithFallback,
} from "../src/schedule.js";

describe("schedule", () => {
  it("maps meteorological months to seasons", () => {
    expect(resolveSeason(3)).toBe("spring");
    expect(resolveSeason(5)).toBe("spring");
    expect(resolveSeason(6)).toBe("summer");
    expect(resolveSeason(9)).toBe("autumn");
    expect(resolveSeason(12)).toBe("winter");
    expect(resolveSeason(2)).toBe("winter");
  });

  it("applies exact seasonal time-of-day cutoffs from spec", () => {
    // Winter: Dawn 06:30-08:30, Day 08:30-16:00, Dusk 16:00-18:00, Night 18:00-06:30
    expect(resolveTimeOfDay("winter", 6, 29)).toBe("night");
    expect(resolveTimeOfDay("winter", 6, 30)).toBe("dawn");
    expect(resolveTimeOfDay("winter", 8, 30)).toBe("day");
    expect(resolveTimeOfDay("winter", 16, 0)).toBe("dusk");
    expect(resolveTimeOfDay("winter", 18, 0)).toBe("night");
    // Summer: Dawn 05:00-07:00, Day 07:00-20:00, Dusk 20:00-21:30, Night 21:30-05:00
    expect(resolveTimeOfDay("summer", 5, 0)).toBe("dawn");
    expect(resolveTimeOfDay("summer", 7, 0)).toBe("day");
    expect(resolveTimeOfDay("summer", 20, 0)).toBe("dusk");
    expect(resolveTimeOfDay("summer", 21, 30)).toBe("night");
    // Spring & Autumn boundaries
    expect(resolveTimeOfDay("spring", 5, 30)).toBe("dawn");
    expect(resolveTimeOfDay("spring", 19, 0)).toBe("dusk");
    expect(resolveTimeOfDay("spring", 21, 0)).toBe("night");
    expect(resolveTimeOfDay("autumn", 6, 30)).toBe("dawn");
    expect(resolveTimeOfDay("autumn", 17, 30)).toBe("dusk");
    expect(resolveTimeOfDay("autumn", 19, 30)).toBe("night");
  });

  it("resolves Halloween, dynamic US Thanksgiving week (Mon-Sun), and Christmas", () => {
    expect(resolveHoliday(2026, 10, 23)).toBeNull();
    expect(resolveHoliday(2026, 10, 24)).toBe("halloween");
    expect(resolveHoliday(2026, 10, 31)).toBe("halloween");
    // 2026 Thanksgiving is Thu Nov 26 -> Mon Nov 23 through Sun Nov 29
    expect(resolveHoliday(2026, 11, 22)).toBeNull();
    expect(resolveHoliday(2026, 11, 23)).toBe("thanksgiving");
    expect(resolveHoliday(2026, 11, 26)).toBe("thanksgiving");
    expect(resolveHoliday(2026, 11, 29)).toBe("thanksgiving");
    expect(resolveHoliday(2026, 11, 30)).toBeNull();
    // 2024 Thanksgiving is Thu Nov 28 -> Mon Nov 25 through Sun Dec 1
    expect(resolveHoliday(2024, 11, 25)).toBe("thanksgiving");
    expect(resolveHoliday(2024, 12, 1)).toBe("thanksgiving");
    expect(resolveHoliday(2026, 12, 11)).toBeNull();
    expect(resolveHoliday(2026, 12, 12)).toBe("christmas");
    expect(resolveHoliday(2026, 12, 26)).toBe("christmas");
    expect(resolveHoliday(2026, 12, 27)).toBeNull();
  });

  it("handles America/Los_Angeles DST transitions and UTC date rollover (Review Focus #1)", () => {
    // Oct 31 2026 21:00 PDT = Nov 1 2026 04:00 UTC -> must still be Oct 31 (halloween, autumn, night)
    const lateHalloween = resolveSchedule(new Date("2026-11-01T04:00:00Z"));
    expect(lateHalloween.pacific.isoDate).toBe("2026-10-31");
    expect(lateHalloween.season).toBe("autumn");
    expect(lateHalloween.timeOfDay).toBe("night");
    expect(lateHalloween.holiday).toBe("halloween");
    expect(lateHalloween.idealKey).toBe("autumn-night-halloween");

    // Spring-forward 2026-03-08: 06:30 PDT = 13:30 UTC -> spring dawn
    const springForward = resolveSchedule(new Date("2026-03-08T13:30:00Z"));
    expect(springForward.pacific.hour).toBe(6);
    expect(springForward.pacific.minute).toBe(30);
    expect(springForward.timeOfDay).toBe("dawn");

    // Fall-back 2026-11-01: 06:30 PST = 14:30 UTC -> autumn dawn
    const fallBack = resolveSchedule(new Date("2026-11-01T14:30:00Z"));
    expect(fallBack.pacific.hour).toBe(6);
    expect(fallBack.pacific.minute).toBe(30);
    expect(fallBack.timeOfDay).toBe("dawn");
    expect(getPacificDateTime(new Date("2026-11-01T14:30:00Z")).isoDate).toBe("2026-11-01");
  });

  it("applies the 4-tier fallback chain cleanly", () => {
    const onlyBaseline = new Set(["autumn-dusk", "autumn-night"]);
    expect(
      selectSceneWithFallback({ season: "winter", timeOfDay: "night", holiday: "christmas" }, onlyBaseline)
    ).toEqual({ key: "autumn-night", fallback: true, idealKey: "winter-night-christmas" });
    expect(
      selectSceneWithFallback({ season: "winter", timeOfDay: "day", holiday: null }, onlyBaseline)
    ).toEqual({ key: "autumn-dusk", fallback: true, idealKey: "winter-day" });

    const withWinterBase = new Set(["autumn-dusk", "autumn-night", "winter-night"]);
    expect(
      selectSceneWithFallback({ season: "winter", timeOfDay: "night", holiday: "christmas" }, withWinterBase)
    ).toEqual({ key: "winter-night", fallback: true, idealKey: "winter-night-christmas" });

    const withChristmas = new Set(["autumn-dusk", "winter-night", "winter-night-christmas"]);
    expect(
      selectSceneWithFallback({ season: "winter", timeOfDay: "night", holiday: "christmas" }, withChristmas)
    ).toEqual({ key: "winter-night-christmas", fallback: false, idealKey: "winter-night-christmas" });
  });
});
