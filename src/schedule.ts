import { SEASONS, type Holiday, type SceneKey, type Season, type TimeOfDay } from "./types.js";

export interface PacificDateTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  isoDate: string;
}

export interface ScheduleResolution {
  pacific: PacificDateTime;
  season: Season;
  timeOfDay: TimeOfDay;
  holiday: Holiday | null;
  idealKey: SceneKey;
}

export interface SelectedScene {
  key: SceneKey;
  fallback: boolean;
  idealKey: SceneKey;
}

const PACIFIC_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

interface TimeCutoffs {
  dawn: number;
  day: number;
  dusk: number;
  night: number;
}

const SEASONAL_CUTOFFS: Record<Season, TimeCutoffs> = {
  winter: { dawn: 6 * 60 + 30, day: 8 * 60 + 30, dusk: 16 * 60, night: 18 * 60 },
  spring: { dawn: 5 * 60 + 30, day: 7 * 60 + 30, dusk: 19 * 60, night: 21 * 60 },
  summer: { dawn: 5 * 60, day: 7 * 60, dusk: 20 * 60, night: 21 * 60 + 30 },
  autumn: { dawn: 6 * 60 + 30, day: 8 * 60 + 30, dusk: 17 * 60 + 30, night: 19 * 60 + 30 },
};

export function getPacificDateTime(date: Date): PacificDateTime {
  const parts = PACIFIC_FORMATTER.formatToParts(date);
  const byType = new Map(parts.map((p) => [p.type, p.value]));
  const year = Number(byType.get("year"));
  const month = Number(byType.get("month"));
  const day = Number(byType.get("day"));
  const rawHour = Number(byType.get("hour"));
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(byType.get("minute"));
  const isoDate = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { year, month, day, hour, minute, isoDate };
}

export function resolveSeason(month: number): Season {
  if (month >= 3 && month <= 5) return "spring";
  if (month >= 6 && month <= 8) return "summer";
  if (month >= 9 && month <= 11) return "autumn";
  return "winter";
}

export function resolveTimeOfDay(season: Season, hour: number, minute: number): TimeOfDay {
  const mins = hour * 60 + minute;
  const c = SEASONAL_CUTOFFS[season];
  if (mins >= c.dawn && mins < c.day) return "dawn";
  if (mins >= c.day && mins < c.dusk) return "day";
  if (mins >= c.dusk && mins < c.night) return "dusk";
  return "night";
}

function getThanksgivingUtcMs(year: number): number {
  const nov1 = new Date(Date.UTC(year, 10, 1, 12, 0, 0));
  const nov1Dow = nov1.getUTCDay(); // 0 = Sun .. 4 = Thu
  const offsetToFirstThu = (4 - nov1Dow + 7) % 7;
  const fourthThuDay = 1 + offsetToFirstThu + 21;
  return Date.UTC(year, 10, fourthThuDay, 12, 0, 0);
}

export function resolveHoliday(year: number, month: number, day: number): Holiday | null {
  if (month === 10 && day >= 24 && day <= 31) return "halloween";
  if (month === 12 && day >= 12 && day <= 26) return "christmas";

  // Note: When Nov 1 is Friday (e.g., 2024, 2030), Thanksgiving Sunday falls on Dec 1
  // (meteorological winter), yielding idealKey "winter-*-thanksgiving". Include "winter"
  // in thanksgiving/overlay.json `seasons` if Dec 1 should display the Thanksgiving overlay.
  const targetMs = Date.UTC(year, month - 1, day, 12, 0, 0);
  const thanksgivingMs = getThanksgivingUtcMs(year);
  const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
  if (targetMs >= thanksgivingMs - threeDaysMs && targetMs <= thanksgivingMs + threeDaysMs) {
    return "thanksgiving";
  }

  return null;
}

export function resolveSchedule(date: Date): ScheduleResolution {
  const pacific = getPacificDateTime(date);
  const season = resolveSeason(pacific.month);
  const timeOfDay = resolveTimeOfDay(season, pacific.hour, pacific.minute);
  const holiday = resolveHoliday(pacific.year, pacific.month, pacific.day);
  const idealKey: SceneKey = holiday
    ? `${season}-${timeOfDay}-${holiday}`
    : `${season}-${timeOfDay}`;
  return { pacific, season, timeOfDay, holiday, idealKey };
}

export function selectSceneWithFallback(
  ideal: { season: Season; timeOfDay: TimeOfDay; holiday: Holiday | null },
  availableKeys: ReadonlySet<string>
): SelectedScene {
  const idealKey: SceneKey = ideal.holiday
    ? `${ideal.season}-${ideal.timeOfDay}-${ideal.holiday}`
    : `${ideal.season}-${ideal.timeOfDay}`;

  if (availableKeys.has(idealKey)) {
    return { key: idealKey, fallback: false, idealKey };
  }

  const seasonalBase: SceneKey = `${ideal.season}-${ideal.timeOfDay}`;
  if (availableKeys.has(seasonalBase)) {
    return { key: seasonalBase, fallback: true, idealKey };
  }

  const preferredSeasons: Season[] = [
    "autumn",
    ...SEASONS.filter((s) => s !== "autumn" && s !== ideal.season),
  ];
  for (const s of preferredSeasons) {
    const candidate: SceneKey = `${s}-${ideal.timeOfDay}`;
    if (availableKeys.has(candidate)) {
      return { key: candidate, fallback: true, idealKey };
    }
  }

  if (availableKeys.has("autumn-dusk")) {
    return { key: "autumn-dusk", fallback: true, idealKey };
  }

  const sorted = [...availableKeys].sort();
  if (sorted.length === 0) {
    throw new Error("No compiled scenes available in manifest");
  }
  return { key: sorted[0] as SceneKey, fallback: true, idealKey };
}
