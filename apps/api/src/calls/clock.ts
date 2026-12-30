import type { DayGroup, Hours } from "@callcenter/contracts";

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The day and minute on a clock in that timezone, with daylight saving applied. */
export function localMinute(at: Date, timeZone: string): { day: DayGroup; minute: number } {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(at).map((part) => [part.type, part.value]));
  const day = parts.weekday === "Sat" ? "saturday" : parts.weekday === "Sun" ? "sunday" : "weekday";
  return { day, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** True only when every set of hours is open in every zone, because we cannot tell which zone is right. */
export function isOpen(at: Date, zones: readonly string[], schedules: readonly Hours[]): boolean {
  return zones.every((zone) => {
    const { day, minute } = localMinute(at, zone);
    return schedules.every((hours) => {
      const window = hours[day];
      return window !== undefined && minute >= window.opens && minute < window.closes;
    });
  });
}

const QUARTER = 15 * 60_000;

/** The next quarter hour that is open, looking eight days ahead so a closed weekend is covered. */
export function nextOpening(from: Date, zones: readonly string[], schedules: readonly Hours[]): Date | null {
  const first = Math.ceil(from.getTime() / QUARTER) * QUARTER;
  for (let step = 0; step < 8 * 24 * 4; step++) {
    const at = new Date(first + step * QUARTER);
    if (isOpen(at, zones, schedules)) return at;
  }
  return null;
}
