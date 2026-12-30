import { describe, expect, it } from "vitest";
import { addMonths, evaluateCall, type CallFacts, type Permission } from "./evaluate.js";
import { isOpen, nextOpening } from "./clock.js";
import { placeOf } from "./number-place.js";

const day = { opens: 480, closes: 1260 };
const usHours = { weekday: day, saturday: day, sunday: day };
const NEW_YORK = "+12125550123";
/** Wednesday 15 July 2026, 14:00 in New York. */
const now = new Date("2026-07-15T18:00:00Z");
const facts = (values: Partial<CallFacts> = {}, number = NEW_YORK): CallFacts => ({
  now,
  kind: "live",
  place: placeOf(number),
  knownZone: null,
  rule: { id: "rule", hours: usHours, registryValidDays: 31 },
  ownHours: usHours,
  stops: { platform: false, workspace: false },
  suppressed: false,
  permissions: [],
  screening: { id: "check", listed: false, checkedOn: "2026-07-01" },
  recentCalls: 0,
  maxCallsPerDay: 3,
  ...values,
});
const why = (values?: Partial<CallFacts>, number?: string) => evaluateCall(facts(values, number)).reasons;
const given = (basis: Permission["basis"], givenOn: string, kind: Permission["kind"] = "live"): Permission => ({
  id: `${basis}-${givenOn}`, kind, granted: basis !== null, basis, givenOn,
});

describe("where a number is", () => {
  it("keeps every timezone an area code touches", () => {
    expect(placeOf("+18505550123").zones).toEqual(["America/Chicago", "America/New_York"]);
    expect(placeOf("+13645550123").zones).toContain("America/Chicago");
    expect(placeOf("+442079460000").zones).toEqual(["Europe/London"]);
  });
  it("tells the US, Canada and other +1 countries apart", () => {
    expect(placeOf("+14165550123").market).toBe("CA");
    expect(placeOf("+12125550123").market).toBe("US");
    for (const other of ["+18765550123", "+17875550123", "+923001234567", "+441534123456"]) {
      expect([other, why({}, other)]).toEqual([other, expect.arrayContaining(["country"])]);
    }
  });
  it("refuses premium numbers", () => expect(why({}, "+19005550123")).toContain("number_type"));
  it("waits when the place is unknown, until someone sets it", () => {
    const place = { ...placeOf(NEW_YORK), zones: [] };
    expect(why({ place })).toEqual(["place_unknown"]);
    expect(why({ place, knownZone: "America/Chicago" })).toEqual([]);
  });
});

describe("calling hours", () => {
  const at = (time: string, values: Partial<CallFacts> = {}, number?: string) => why({ now: new Date(time), ...values }, number);
  it("opens and closes on the exact minute", () => {
    expect(at("2026-07-15T11:59:59Z")).toEqual(["hours"]);
    expect(at("2026-07-15T12:00:00Z")).toEqual([]);
    expect(at("2026-07-16T00:59:59Z")).toEqual([]);
    expect(at("2026-07-16T01:00:00Z")).toEqual(["hours"]);
  });
  it("follows daylight saving", () => {
    expect(at("2026-01-15T12:30:00Z", { screening: { id: "c", listed: false, checkedOn: "2026-01-10" } })).toEqual(["hours"]);
    expect(isOpen(new Date("2026-07-15T12:30:00Z"), ["America/New_York"], [usHours])).toBe(true);
    // The US and UK change their clocks on different dates.
    const nine = { weekday: { opens: 540, closes: 1200 } };
    expect(isOpen(new Date("2026-03-27T08:30:00Z"), ["Europe/London"], [nine])).toBe(false);
    expect(isOpen(new Date("2026-03-30T08:30:00Z"), ["Europe/London"], [nine])).toBe(true);
  });
  it("needs every possible zone to be open", () => {
    // 08:30 in New York is 07:30 in Chicago.
    expect(at("2026-07-15T12:30:00Z", {}, "+18505550123")).toEqual(["hours"]);
    // Someone with a New York number who has moved to California.
    expect(at("2026-07-15T14:30:00Z", { knownZone: "America/Los_Angeles" })).toEqual(["hours"]);
  });
  it("lets a call center narrow the law but never widen it", () => {
    const allDay = { opens: 0, closes: 1440 };
    expect(at("2026-07-15T11:00:00Z", { ownHours: { weekday: allDay } })).toEqual(["hours"]);
    expect(why({ ownHours: { weekday: { opens: 540, closes: 720 } } })).toEqual(["hours"]);
    expect(why({ ownHours: {} })).toEqual(["hours"]);
  });
  it("finds the next opening across a closed weekend, and none when never open", () => {
    const weekdays = { weekday: { opens: 540, closes: 1200 } };
    const friday = new Date("2026-07-18T01:00:00Z");
    expect(nextOpening(friday, ["America/New_York"], [usHours, weekdays])?.toISOString()).toBe("2026-07-20T13:00:00.000Z");
    expect(nextOpening(friday, ["America/New_York"], [usHours, {}])).toBeNull();
    // Open together only from 11:00 Eastern to 20:00 Eastern.
    expect(evaluateCall(facts({ now: friday, ownHours: weekdays, knownZone: "America/Los_Angeles" })).nextAllowedAt).toBe("2026-07-20T16:00:00.000Z");
  });
  it("does not promise a time when something else is wrong", () => {
    expect(evaluateCall(facts({ now: new Date("2026-07-15T05:00:00Z"), suppressed: true })).nextAllowedAt).toBeNull();
  });
});

describe("registries and permission", () => {
  const listed = { id: "check", listed: true, checkedOn: "2026-07-01" };
  it("needs a clean check that is recent enough", () => {
    expect(why({ screening: null })).toEqual(["not_screened"]);
    expect(why({ screening: listed })).toEqual(["registry_listed"]);
    expect(why({ screening: { ...listed, listed: false, checkedOn: "2026-06-14" } })).toEqual([]);
    expect(why({ screening: { ...listed, listed: false, checkedOn: "2026-06-13" } })).toEqual(["screening_old"]);
  });
  it("accepts the reasons each country accepts, for as long as it accepts them", () => {
    const cases: [string, Permission["basis"], string, boolean][] = [
      [NEW_YORK, "written", "2015-01-01", true],
      [NEW_YORK, "verbal", "2026-07-01", false],
      [NEW_YORK, "customer", "2025-01-15", true],
      [NEW_YORK, "customer", "2025-01-14", false],
      [NEW_YORK, "enquiry", "2026-04-15", true],
      [NEW_YORK, "enquiry", "2026-04-14", false],
      [NEW_YORK, "business", "2020-01-01", true],
      ["+14165550123", "enquiry", "2026-01-15", true],
      ["+14165550123", "verbal", "2020-01-01", true],
      ["+442079460000", "verbal", "2020-01-01", true],
      ["+442079460000", "customer", "2026-07-01", false],
      ["+442079460000", "business", "2026-07-01", false],
    ];
    for (const [number, basis, givenOn, ok] of cases) {
      const reasons = why({ screening: listed, permissions: [given(basis, givenOn)], now: new Date("2026-07-15T16:00:00Z") }, number);
      expect([number, basis, givenOn, reasons.includes("registry_listed")]).toEqual([number, basis, givenOn, !ok]);
    }
  });
  it("lets a withdrawal cancel what came before and not what comes after", () => {
    const before = given("written", "2026-01-01");
    const withdrawn = given(null, "2026-02-01");
    expect(why({ screening: listed, permissions: [before, withdrawn] })).toEqual(["registry_listed"]);
    expect(why({ screening: listed, permissions: [before, withdrawn, given("written", "2026-03-01")] })).toEqual([]);
  });
  it("never lets permission beat the do-not-contact list or a stop", () => {
    const permissions = [given("written", "2026-01-01")];
    expect(why({ permissions, suppressed: true })).toEqual(["do_not_contact"]);
    expect(why({ permissions, stops: { platform: true, workspace: true } })).toEqual(["platform_stop", "workspace_stop"]);
  });
  it("needs separate written consent for automated calls", () => {
    expect(why({ kind: "automated" })).toEqual(["consent_needed"]);
    expect(why({ kind: "automated", permissions: [given("written", "2026-01-01", "live")] })).toEqual(["consent_needed"]);
    expect(why({ kind: "automated", permissions: [given("customer", "2026-07-01", "automated")] })).toEqual(["consent_needed"]);
    expect(why({ kind: "automated", permissions: [given("written", "2026-01-01", "automated")] })).toEqual([]);
  });
  it("stops at the daily limit and without rules", () => {
    expect(why({ recentCalls: 2 })).toEqual([]);
    expect(why({ recentCalls: 3 })).toEqual(["daily_limit"]);
    expect(why({ rule: null })).toEqual(["no_rules"]);
  });
  it("adds months without spilling into the next one", () => {
    expect(addMonths("2025-08-31", 6)).toBe("2026-02-28");
    expect(addMonths("2026-01-15", 18)).toBe("2027-07-15");
  });
});
