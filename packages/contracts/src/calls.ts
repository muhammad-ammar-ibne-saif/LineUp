import { z } from "zod";
import { idSchema, marketSchema, timezoneSchema, type Market } from "./common.js";

export const DAY_GROUPS = { weekday: "Monday to Friday", saturday: "Saturday", sunday: "Sunday" } as const;
export type DayGroup = keyof typeof DAY_GROUPS;
export const DAY_KEYS = Object.keys(DAY_GROUPS) as [DayGroup, ...DayGroup[]];

/** Minutes after midnight. A missing day means no calls. */
export type Hours = Partial<Record<DayGroup, { opens: number; closes: number }>>;

/** Live calls have a person speaking. Automated ones play a recording or use an AI voice. */
export const CALL_KINDS = { live: "Calls from a person", automated: "Automated or AI voice calls" } as const;
export type CallKind = keyof typeof CALL_KINDS;

export const REGISTRIES: Record<Market, string> = {
  US: "National Do Not Call Registry",
  GB: "TPS and CTPS",
  CA: "National Do Not Call List",
};

type Lasts = number | "until withdrawn" | null;
/**
 * Why a number may be called although it is on (or not yet checked against) the national registry, and for how
 * many months. Empty means that reason does not count in that country.
 */
export const PERMISSION_BASES: Record<string, { label: string; months: Record<Market, Lasts> }> = {
  written: {
    label: "Written consent",
    months: { US: "until withdrawn", GB: "until withdrawn", CA: "until withdrawn" },
  },
  verbal: { label: "Recorded verbal consent", months: { US: null, GB: "until withdrawn", CA: "until withdrawn" } },
  customer: { label: "Bought from us", months: { US: 18, GB: null, CA: 18 } },
  enquiry: { label: "Asked us about buying", months: { US: 3, GB: null, CA: 6 } },
  business: { label: "Business number", months: { US: "until withdrawn", GB: null, CA: "until withdrawn" } },
};
export const PERMISSION_BASIS_KEYS = ["written", "verbal", "customer", "enquiry", "business"] as const;
export type PermissionBasis = (typeof PERMISSION_BASIS_KEYS)[number];

/** Whether a reason counts for this kind of call in this country. Automated calls always need it in writing. */
export function permissionCounts(basis: PermissionBasis, kind: CallKind, market: Market): boolean {
  if (kind === "automated") return basis === "written";
  return PERMISSION_BASES[basis]!.months[market] !== null;
}

export const CALL_REASONS = {
  platform_stop: "Calling is stopped by the platform team",
  workspace_stop: "Calling is paused in your call center",
  do_not_contact: "This number is on your do-not-contact list",
  country: "Only numbers in the UK, US and Canada can be called",
  number_type: "This is a premium or special-rate number",
  no_rules: "No calling rules are set for this country",
  place_unknown: "We do not know what time it is there. Set the person's location",
  hours: "It is outside calling hours there",
  not_screened: "This number has not been checked against the national registry",
  screening_old: "The registry check is too old",
  registry_listed: "This number is on the national do-not-call registry",
  consent_needed: "Automated calls need written consent",
  daily_limit: "This number has been called enough in the last 24 hours",
} as const;
export type CallReason = keyof typeof CALL_REASONS;

const minute = z.int().min(0).max(1440);
export const hoursSchema = z
  .partialRecord(z.enum(DAY_KEYS), z.object({ opens: minute, closes: minute }))
  .superRefine((hours, context) => {
    for (const day of DAY_KEYS) {
      const window = hours[day];
      if (!window) continue;
      if (window.opens % 15 || window.closes % 15) {
        context.addIssue({ code: "custom", path: [day], message: "Use quarter hours, such as 9:00 or 9:15" });
      } else if (window.closes <= window.opens) {
        context.addIssue({ code: "custom", path: [day], message: "The end must be after the start" });
      }
    }
  });

export const startCallSchema = z.object({ number: z.string().regex(/^\+\d{7,15}$/) });
export type StartCall = z.infer<typeof startCallSchema>;

const today = () => new Date().toISOString().slice(0, 10);
/** A day that has already happened somewhere on Earth, so nobody's local date is refused. */
const pastDate = z.iso
  .date("Choose a date")
  .refine((value) => value <= new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10), "Choose today or earlier");

export const recordPermissionSchema = z.object({
  number: startCallSchema.shape.number,
  kind: z.enum(["live", "automated"]),
  basis: z.enum(PERMISSION_BASIS_KEYS),
  givenOn: pastDate,
  evidence: z.string().trim().min(5, "Say where the proof is kept").max(500),
});
export type RecordPermission = z.infer<typeof recordPermissionSchema>;

export const withdrawPermissionSchema = z.object({
  number: startCallSchema.shape.number,
  evidence: z.string().trim().min(3, "Say how they told you").max(500),
});
export type WithdrawPermission = z.infer<typeof withdrawPermissionSchema>;

export const setPlaceSchema = z.object({ timeZone: timezoneSchema.nullable() });
export type SetPlace = z.infer<typeof setPlaceSchema>;

export const saveCallSettingsSchema = z.object({ hours: hoursSchema, maxCallsPerDay: z.int().min(1).max(10) });
export type SaveCallSettings = z.infer<typeof saveCallSettingsSchema>;

export const stopCallingSchema = z.object({ reason: z.string().trim().min(5, "Give a reason").max(300) });
export type StopCalling = z.infer<typeof stopCallingSchema>;

export const saveCallRuleSchema = z.object({
  market: marketSchema,
  hours: hoursSchema.refine((hours) => Object.keys(hours).length > 0, "Allow at least one day"),
  registryValidDays: z.int().min(1).max(90),
  effectiveFrom: z.iso.date("Choose a date").refine((value) => value >= today(), "Choose today or later"),
  note: z.string().trim().min(10, "Say who approved this and where the rule comes from").max(500),
});
export type SaveCallRule = z.infer<typeof saveCallRuleSchema>;

export const startScreeningSchema = z.object({ market: marketSchema });
export type StartScreening = z.infer<typeof startScreeningSchema>;

export const finishScreeningSchema = z.object({
  /** What the uploaded file holds, or that no number was found on the registry. */
  meaning: z.enum(["listed", "clear", "none"]),
  reference: z.string().trim().min(3, "Enter your registry subscription or licence number").max(80),
  checkedOn: pastDate,
});
export type FinishScreening = z.infer<typeof finishScreeningSchema>;

export const callListSchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(["called", "blocked"]).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export type CallList = z.infer<typeof callListSchema>;

export interface CallCheck {
  allowed: boolean;
  reasons: CallReason[];
  /** The next moment calling hours are open, when hours are the only thing in the way. */
  nextAllowedAt: string | null;
  /** Every timezone the number or person may be in. */
  zones: string[];
}

export interface PhoneStatus {
  number: string;
  display: string;
  market: Market | null;
  blocked: boolean;
  check: CallCheck;
  permission: { kind: CallKind; basis: PermissionBasis; givenOn: string } | null;
}

export interface CallingStop {
  id: string;
  byPlatform: boolean;
  reason: string;
  startedBy: string;
  createdAt: string;
}

export interface CallRule {
  id: string;
  market: Market;
  hours: Hours;
  registryValidDays: number;
  effectiveFrom: string;
  note: string;
  createdBy: string;
  current: boolean;
}

export interface Screening {
  id: string;
  market: Market;
  status: "open" | "done" | "cancelled";
  numbers: number;
  listed: number;
  reference: string | null;
  checkedOn: string | null;
  createdBy: string;
  createdAt: string;
}

export interface CallSetup {
  hours: Hours;
  maxCallsPerDay: number;
  stops: CallingStop[];
  rules: CallRule[];
  /** Numbers on open leads whose registry check is missing or about to run out. */
  toScreen: Record<Market, number>;
  screenings: Screening[];
}

export interface CallRecord {
  id: string;
  leadId: string;
  leadName: string;
  number: string;
  agent: string;
  createdAt: string;
  allowed: boolean;
  reasons: CallReason[];
  outcome: string | null;
}

export const formatMinute = (value: number) =>
  `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
