import { and, asc, desc, eq, gt, inArray, isNull, lte } from "drizzle-orm";
import type { CallKind, Hours, Market } from "@callcenter/contracts";
import type { Tx } from "../database/database.js";
import {
  callHours,
  callingStops,
  callPermissions,
  callRuleHours,
  callRules,
  calls,
  callSettings,
  screeningNumbers,
  screenings,
  suppressions,
} from "../database/schema.js";
import type { CallFacts } from "./evaluate.js";
import { placeOf } from "./number-place.js";

const toHours = (rows: { day: keyof Hours; opens: number; closes: number }[]): Hours =>
  Object.fromEntries(rows.map(({ day, opens, closes }) => [day, { opens, closes }]));

/** The rule in force for a country at a moment. */
export async function readRule(tx: Tx, market: Market, at: Date): Promise<CallFacts["rule"]> {
  const [rule] = await tx
    .select({ id: callRules.id, registryValidDays: callRules.registryValidDays })
    .from(callRules)
    .where(and(eq(callRules.market, market), lte(callRules.effectiveFrom, at)))
    .orderBy(desc(callRules.effectiveFrom), desc(callRules.id))
    .limit(1);
  if (!rule) return null;
  return { ...rule, hours: toHours(await tx.select().from(callRuleHours).where(eq(callRuleHours.ruleId, rule.id))) };
}

export const readOwnHours = async (tx: Tx) => toHours(await tx.select().from(callHours));

export const readOpenStops = (tx: Tx) =>
  tx.select().from(callingStops).where(isNull(callingStops.endedAt)).orderBy(desc(callingStops.byPlatform));

/** Gathers everything the decision needs, for all of a person's numbers in one go. */
export async function readFacts(
  tx: Tx,
  numbers: string[],
  { kind, knownZone, now = new Date() }: { kind: CallKind; knownZone: string | null; now?: Date },
): Promise<Map<string, CallFacts>> {
  const places = new Map(numbers.map((number) => [number, placeOf(number)]));
  const rules = new Map<Market, CallFacts["rule"]>();
  for (const { market } of places.values()) {
    if (market && !rules.has(market)) rules.set(market, await readRule(tx, market, now));
  }
  const ownHours = await readOwnHours(tx);
  const [settings] = await tx.select().from(callSettings);
  const stops = await readOpenStops(tx);
  const blocked = await tx
    .select({ number: suppressions.number })
    .from(suppressions)
    .where(inArray(suppressions.number, numbers));
  const permissions = await tx
    .select()
    .from(callPermissions)
    .where(inArray(callPermissions.number, numbers))
    .orderBy(asc(callPermissions.id));
  const results = await tx
    .select({
      number: screeningNumbers.number,
      listed: screeningNumbers.listed,
      market: screenings.market,
      id: screenings.id,
      checkedOn: screenings.checkedOn,
    })
    .from(screeningNumbers)
    .innerJoin(screenings, eq(screenings.id, screeningNumbers.screeningId))
    .where(and(inArray(screeningNumbers.number, numbers), eq(screenings.status, "done")))
    .orderBy(desc(screenings.checkedOn), desc(screenings.id));
  const recent = await tx
    .select({ number: calls.number })
    .from(calls)
    .where(and(inArray(calls.number, numbers), gt(calls.startedAt, new Date(now.getTime() - 86_400_000))));

  return new Map(
    [...places].map(([number, place]) => {
      const latest = results.find((item) => item.number === number && item.market === place.market);
      return [
        number,
        {
          now,
          kind,
          place,
          knownZone,
          rule: (place.market && rules.get(place.market)) ?? null,
          ownHours,
          stops: {
            platform: stops.some((stop) => stop.byPlatform),
            workspace: stops.some((stop) => !stop.byPlatform),
          },
          suppressed: blocked.some((item) => item.number === number),
          permissions: permissions.filter((item) => item.number === number),
          // A number the result says nothing about counts as listed.
          screening: latest ? { id: latest.id, listed: latest.listed ?? true, checkedOn: latest.checkedOn! } : null,
          recentCalls: recent.filter((item) => item.number === number).length,
          maxCallsPerDay: settings!.maxCallsPerDay,
        },
      ];
    }),
  );
}
