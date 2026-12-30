import { z } from "zod";
import type { PhoneStatus } from "./calls.js";
import { emailSchema, idSchema, marketSchema, minorUnitsSchema, nameSchema, type Currency } from "./common.js";

export const STAGE_KINDS = { open: "In progress", won: "Won", lost: "Lost" } as const;
export type StageKind = keyof typeof STAGE_KINDS;

/** What logging an outcome does besides adding it to the history. */
export const OUTCOME_EFFECTS = {
  none: "Only record it",
  follow_up: "Ask for a callback time",
  close_lost: "Close as lost",
  close_won: "Close as won",
  suppress: "Close as lost and never contact again",
} as const;
export type OutcomeEffect = keyof typeof OUTCOME_EFFECTS;

const optionalText = (max: number) => z.string().trim().max(max).transform((value) => value || null).nullable();
const phoneInput = z.string().trim().min(5, "Enter a phone number").max(40);
const version = z.int().min(1);
/** A time as shown on the workspace's clock. The API turns it into an exact moment. */
export const localTimeSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Choose a date and time");

const leadFields = {
  name: nameSchema,
  company: optionalText(160),
  email: z.union([z.literal("").transform(() => null), z.null(), emailSchema]),
  sourceId: idSchema.nullable(),
  valueMinor: minorUnitsSchema.nullable(),
};
export const createLeadSchema = z.object({ ...leadFields, phone: phoneInput, country: marketSchema });
export type CreateLead = z.infer<typeof createLeadSchema>;

export const updateLeadSchema = z.object({ ...leadFields, version });
export type UpdateLead = z.infer<typeof updateLeadSchema>;

export const moveLeadSchema = z.object({ stageId: idSchema, version });
export type MoveLead = z.infer<typeof moveLeadSchema>;

export const addNoteSchema = z.object({ body: z.string().trim().min(1, "Write a note").max(4000) });
export type AddNote = z.infer<typeof addNoteSchema>;

export const logOutcomeSchema = z.object({
  outcomeId: idSchema,
  note: optionalText(4000),
  followUpAt: localTimeSchema.nullable(),
  version,
});
export type LogOutcome = z.infer<typeof logOutcomeSchema>;

export const scheduleFollowUpSchema = z.object({ dueAt: localTimeSchema, note: optionalText(500) });
export type ScheduleFollowUp = z.infer<typeof scheduleFollowUpSchema>;

const leadIds = z.array(idSchema).min(1, "Choose at least one lead").max(500);
export const assignLeadsSchema = z.discriminatedUnion("to", [
  z.object({ to: z.literal("member"), leadIds, memberId: idSchema }),
  z.object({ to: z.literal("nobody"), leadIds }),
  z.object({ to: z.literal("share"), leadIds, teamId: idSchema.nullable() }),
]);
export type AssignLeads = z.infer<typeof assignLeadsSchema>;

export const requestTransferSchema = z.object({
  toMemberId: idSchema,
  reason: z.string().trim().min(3, "Tell your colleague why").max(500),
});
export type RequestTransfer = z.infer<typeof requestTransferSchema>;

export const LEAD_PAGE_SIZE = 50;
export const leadListSchema = z.object({
  search: z.string().trim().max(100).optional(),
  stage: idSchema.optional(),
  owner: z.union([idSchema, z.literal("none")]).optional(),
  source: idSchema.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export type LeadList = z.infer<typeof leadListSchema>;

export const IMPORT_LIMITS = { bytes: 4 * 1024 * 1024, rows: 20_000, columns: 60 } as const;
export const IMPORT_FIELDS = {
  name: "Full name",
  firstName: "First name",
  lastName: "Last name",
  phone: "Phone",
  otherPhone: "Second phone",
  email: "Email",
  company: "Company",
  value: "Deal value",
  note: "Note",
} as const;
export type ImportField = keyof typeof IMPORT_FIELDS;
export const IMPORT_FIELD_KEYS = Object.keys(IMPORT_FIELDS) as [ImportField, ...ImportField[]];

export const startImportSchema = z.object({
  /** Which column (counted from 0) fills each field. */
  mapping: z
    .partialRecord(z.enum(IMPORT_FIELD_KEYS), z.int().min(0).max(IMPORT_LIMITS.columns - 1))
    .refine((map) => map.phone !== undefined, { path: ["phone"], message: "Choose the phone column" })
    .refine((map) => map.name !== undefined || map.firstName !== undefined, {
      path: ["name"],
      message: "Choose a name column",
    }),
  country: marketSchema,
  sourceName: z.string().trim().min(2, "Name the source").max(80),
  share: z.boolean(),
});
export type StartImport = z.infer<typeof startImportSchema>;

const uniqueNames = (items: { name: string }[]) =>
  new Set(items.map((item) => item.name.toLowerCase())).size === items.length;
const labelSchema = z.string().trim().min(2, "Use at least 2 characters").max(40);

/** The whole list in order. Items without an id are new; missing ones are retired. */
export const saveStagesSchema = z.object({
  stages: z
    .array(z.object({ id: idSchema.nullable(), name: labelSchema, kind: z.enum(["open", "won", "lost"]) }))
    .max(20)
    .refine(uniqueNames, "Two stages have the same name")
    .refine(
      (items) => (["open", "won", "lost"] as const).every((kind) => items.some((item) => item.kind === kind)),
      "Keep at least one stage in progress, one won and one lost",
    ),
});
export type SaveStages = z.infer<typeof saveStagesSchema>;

export const saveOutcomesSchema = z.object({
  outcomes: z
    .array(
      z.object({
        id: idSchema.nullable(),
        name: labelSchema,
        effect: z.enum(["none", "follow_up", "close_lost", "close_won", "suppress"]),
      }),
    )
    .min(1, "Keep at least one outcome")
    .max(20)
    .refine(uniqueNames, "Two outcomes have the same name")
    .refine((items) => items.some((item) => item.effect === "suppress"), "Keep one outcome that stops all contact"),
});
export type SaveOutcomes = z.infer<typeof saveOutcomesSchema>;

export const saveAssignmentSchema = z.object({
  automatic: z.boolean(),
  strategy: z.enum(["round_robin", "least_busy"]),
  teamId: idSchema.nullable(),
  maxOpenLeads: z.int().min(1).max(10_000).nullable(),
});
export type SaveAssignment = z.infer<typeof saveAssignmentSchema>;

export const addSuppressionSchema = z.object({
  phone: phoneInput,
  country: marketSchema,
  reason: z.string().trim().min(3, "Give a reason").max(200),
});
export type AddSuppression = z.infer<typeof addSuppressionSchema>;

export interface Stage {
  id: string;
  name: string;
  kind: StageKind;
}
export interface Outcome {
  id: string;
  name: string;
  effect: OutcomeEffect;
}
export interface LeadAgent {
  id: string;
  name: string;
  teamId: string | null;
  openLeads: number;
}

/** Everything the lead forms need to offer choices. */
export interface LeadOptions {
  currency: Currency;
  stages: Stage[];
  outcomes: Outcome[];
  sources: { id: string; name: string }[];
  agents: LeadAgent[];
  teams: { id: string; name: string }[];
}

export interface LeadRow {
  id: string;
  name: string;
  company: string | null;
  phone: string;
  stage: Stage;
  owner: { id: string; name: string } | null;
  source: string | null;
  valueMinor: number | null;
  followUpAt: string | null;
  lastActivityAt: string | null;
  createdAt: string;
  version: number;
}

export type LeadEventKind =
  | "created"
  | "note"
  | "outcome"
  | "stage"
  | "assigned"
  | "transfer"
  | "follow_up"
  | "edited";

export interface LeadEvent {
  id: string;
  kind: LeadEventKind;
  actor: string;
  title: string;
  body: string | null;
  createdAt: string;
}

export interface Transfer {
  id: string;
  leadId: string;
  leadName: string;
  from: string;
  to: string;
  reason: string;
  createdAt: string;
}

export interface LeadDetail extends LeadRow {
  email: string | null;
  sourceId: string | null;
  phones: PhoneStatus[];
  /** Where the person is, when someone has set it. */
  timeZone: string | null;
  /** A call this viewer started and has not logged yet. */
  openCall: { number: string; startedAt: string } | null;
  followUp: { id: string; dueAt: string; note: string | null } | null;
  transfer: (Transfer & { mine: "sent" | "received" | null }) | null;
  events: LeadEvent[];
  /** False when the viewer may look but not work on it. */
  canWork: boolean;
}

export type QueueReason = "due" | "new" | "open" | "later";
export interface WorkQueue {
  leads: (LeadRow & { reason: QueueReason })[];
  counts: Record<QueueReason, number>;
  received: Transfer[];
}

export interface BoardColumn extends Stage {
  count: number;
  valueMinor: number;
  leads: LeadRow[];
}

export interface LeadReport {
  unassigned: number;
  overdue: number;
  agents: {
    id: string;
    name: string;
    open: number;
    overdue: number;
    outcomesToday: number;
    won: number;
    lost: number;
  }[];
}

export type ImportStatus = "mapping" | "queued" | "running" | "done" | "failed" | "undone";
export type ImportRowStatus = "pending" | "imported" | "duplicate" | "blocked" | "invalid";

export interface ImportSummary {
  id: string;
  fileName: string;
  status: ImportStatus;
  createdBy: string;
  createdAt: string;
  rows: Record<ImportRowStatus, number>;
}

export interface ImportDetail extends ImportSummary {
  columns: string[];
  sample: string[][];
  suggested: Partial<Record<ImportField, number>>;
  problems: { row: number; status: ImportRowStatus; problem: string | null; cells: string[] }[];
}

export interface LeadSetup {
  stages: (Stage & { leads: number })[];
  outcomes: Outcome[];
  assignment: SaveAssignment;
  teams: { id: string; name: string }[];
  suppressions: { number: string; display: string; reason: string; createdAt: string }[];
  suppressionTotal: number;
}
