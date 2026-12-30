import {
  PERMISSION_BASES,
  permissionCounts,
  type CallCheck,
  type CallKind,
  type CallReason,
  type Hours,
  type PermissionBasis,
} from "@callcenter/contracts";
import { isOpen, nextOpening } from "./clock.js";
import type { NumberPlace } from "./number-place.js";

export interface Permission {
  id: string;
  kind: CallKind;
  granted: boolean;
  basis: PermissionBasis | null;
  givenOn: string;
}

export interface CallFacts {
  now: Date;
  kind: CallKind;
  place: NumberPlace;
  /** Set by a person. It adds to the area code's zones and never replaces them. */
  knownZone: string | null;
  rule: { id: string; hours: Hours; registryValidDays: number } | null;
  ownHours: Hours;
  stops: { platform: boolean; workspace: boolean };
  suppressed: boolean;
  /** Oldest first. */
  permissions: Permission[];
  screening: { id: string; listed: boolean; checkedOn: string } | null;
  recentCalls: number;
  maxCallsPerDay: number;
}

export interface Decision extends CallCheck {
  ruleId: string | null;
  permissionId: string | null;
  screeningId: string | null;
}

/**
 * Decides whether one call may be made now. It has no side effects and collects every reason, so the person
 * sees all that is wrong at once. Anything unknown counts against the call.
 */
export function evaluateCall(facts: CallFacts): Decision {
  const { now, kind, place, rule } = facts;
  const { market } = place;
  const reasons: CallReason[] = [];
  const zones = [...new Set([...place.zones, ...(facts.knownZone ? [facts.knownZone] : [])])];

  if (facts.stops.platform) reasons.push("platform_stop");
  if (facts.stops.workspace) reasons.push("workspace_stop");
  if (facts.suppressed) reasons.push("do_not_contact");
  if (!market) reasons.push("country");
  if (place.special) reasons.push("number_type");

  const permission = validPermission(facts);
  if (kind === "automated") {
    if (!permission) reasons.push("consent_needed");
  } else if (market && rule && !permission) {
    const { screening } = facts;
    if (!screening) reasons.push("not_screened");
    else if (screening.listed) reasons.push("registry_listed");
    else if (daysBetween(screening.checkedOn, now) > rule.registryValidDays) reasons.push("screening_old");
  }
  if (facts.recentCalls >= facts.maxCallsPerDay) reasons.push("daily_limit");

  let nextAllowedAt: string | null = null;
  if (market && !rule) reasons.push("no_rules");
  else if (market && zones.length === 0) reasons.push("place_unknown");
  else if (rule) {
    const schedules = [rule.hours, facts.ownHours];
    if (!isOpen(now, zones, schedules)) {
      if (reasons.length === 0) nextAllowedAt = nextOpening(now, zones, schedules)?.toISOString() ?? null;
      reasons.push("hours");
    }
  }
  return {
    allowed: reasons.length === 0,
    reasons,
    nextAllowedAt,
    zones,
    ruleId: rule?.id ?? null,
    permissionId: permission?.id ?? null,
    screeningId: facts.screening?.id ?? null,
  };
}

/** The newest permission that still counts. A withdrawal cancels all of that kind before it. */
export function validPermission({ now, kind, place, permissions }: Pick<CallFacts, "now" | "kind" | "place" | "permissions">) {
  const { market } = place;
  if (!market) return null;
  const own = permissions.filter((item) => item.kind === kind);
  const withdrawnAt = own.findLastIndex((item) => !item.granted);
  return (
    own.slice(withdrawnAt + 1).findLast(({ basis, givenOn }) => {
      if (!basis || !permissionCounts(basis, kind, market)) return false;
      const lasts = PERMISSION_BASES[basis]!.months[market];
      if (typeof lasts !== "number") return true;
      return now.toISOString().slice(0, 10) <= addMonths(givenOn, lasts);
    }) ?? null
  );
}

const daysBetween = (day: string, now: Date) =>
  Math.floor((Date.parse(now.toISOString().slice(0, 10)) - Date.parse(day)) / 86_400_000);

/** 31 August plus 6 months is 28 February, not 3 March. */
export function addMonths(day: string, months: number): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(date, lastDay))).toISOString().slice(0, 10);
}
