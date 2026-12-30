import { z } from "zod";
import type { FeatureKey, PlatformRole } from "./access.js";
import type { CallingStop } from "./calls.js";
import { FEATURE_KEYS } from "./access.js";
import {
  currencySchema,
  emailSchema,
  idSchema,
  marketSchema,
  minorUnitsSchema,
  nameSchema,
  slugSchema,
  timezoneSchema,
  type Currency,
  type Market,
} from "./common.js";

export const TENANT_STATUSES = ["pending", "active", "suspended", "closed"] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

/** A closed call center is final; everything else can move as listed. */
export const TENANT_TRANSITIONS: Record<TenantStatus, readonly TenantStatus[]> = {
  pending: ["active", "closed"],
  active: ["suspended", "closed"],
  suspended: ["active", "closed"],
  closed: [],
};

export const createTenantSchema = z.object({
  name: nameSchema,
  slug: slugSchema,
  market: marketSchema,
  timezone: timezoneSchema,
  planId: idSchema,
  seats: z.int().min(1).max(5000),
  ownerName: nameSchema,
  ownerEmail: emailSchema,
});
export type CreateTenant = z.infer<typeof createTenantSchema>;

export const changeTenantStatusSchema = z.object({
  status: z.enum(["active", "suspended", "closed"]),
  reason: z.string().trim().min(5, "Give a reason of at least 5 characters").max(500),
});
export type ChangeTenantStatus = z.infer<typeof changeTenantStatusSchema>;

export const changeSubscriptionSchema = z.object({ planId: idSchema, seats: z.int().min(1).max(5000) });
export type ChangeSubscription = z.infer<typeof changeSubscriptionSchema>;

export const setFeatureSchema = z.object({
  feature: z.enum(FEATURE_KEYS),
  /** null returns the feature to whatever the plan says. */
  enabled: z.boolean().nullable(),
});
export type SetFeature = z.infer<typeof setFeatureSchema>;

export const savePlanSchema = z.object({
  name: nameSchema,
  currency: currencySchema,
  baseMinor: minorUnitsSchema,
  seatMinor: minorUnitsSchema,
  maxSeats: z.int().min(1).max(5000),
  isActive: z.boolean(),
  features: z.array(z.enum(FEATURE_KEYS)).max(FEATURE_KEYS.length),
});
export type SavePlan = z.infer<typeof savePlanSchema>;

export const PAYMENT_METHODS = {
  bank_transfer: "Bank transfer",
  cash: "Cash",
  cheque: "Cheque",
  other: "Other",
} as const;
export type PaymentMethod = keyof typeof PAYMENT_METHODS;

export const createInvoiceSchema = z.object({
  tenantId: idSchema,
  dueInDays: z.int().min(0).max(120),
  extraLines: z
    .array(
      z.object({
        description: z.string().trim().min(2).max(200),
        quantity: z.int().min(1).max(100_000),
        unitMinor: minorUnitsSchema,
      }),
    )
    .max(50)
    .default([]),
});
export type CreateInvoice = z.infer<typeof createInvoiceSchema>;

export const recordPaymentSchema = z.object({
  /** Made once per form, so a double click or a retry cannot record the money twice. */
  idempotencyKey: idSchema,
  amountMinor: z.int().min(1).max(100_000_000),
  method: z.enum(["bank_transfer", "cash", "cheque", "other"]),
  reference: z.string().trim().min(2, "Add the bank or receipt reference").max(120),
});
export type RecordPayment = z.infer<typeof recordPaymentSchema>;

export const adjustCreditSchema = z.object({
  idempotencyKey: idSchema,
  amountMinor: z
    .int()
    .min(-100_000_000)
    .max(100_000_000)
    .refine((value) => value !== 0, "Enter an amount"),
  reason: z.string().trim().min(5, "Give a reason of at least 5 characters").max(300),
});
export type AdjustCredit = z.infer<typeof adjustCreditSchema>;

export const startSupportSchema = z.object({
  reason: z.string().trim().min(10, "Explain why in at least 10 characters").max(500),
  minutes: z.union([z.literal(15), z.literal(30), z.literal(60)]),
});
export type StartSupport = z.infer<typeof startSupportSchema>;

export const INVOICE_STATUSES = ["draft", "issued", "paid", "void"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export interface Me {
  user: { id: string; name: string; email: string; twoFactorEnabled: boolean };
  platformRole: PlatformRole | null;
  workspaces: { slug: string; name: string; role: string; status: TenantStatus }[];
}

export interface PlatformOverview {
  tenants: Record<TenantStatus, number>;
  seatsSold: number;
  seatsUsed: number;
  recurring: { currency: Currency; amountMinor: number }[];
  outstanding: { currency: Currency; amountMinor: number; overdueMinor: number }[];
  attention: { tenantId: string; name: string; reason: string }[];
}

export interface TenantRow {
  id: string;
  name: string;
  slug: string;
  market: Market;
  status: TenantStatus;
  planName: string;
  seats: number;
  seatsUsed: number;
  createdAt: string;
}

export interface TenantDetail extends TenantRow {
  timezone: string;
  planId: string;
  currency: Currency;
  baseMinor: number;
  seatMinor: number;
  creditMinor: number;
  owner: { name: string; email: string; state: "invited" | "active" } | null;
  features: { key: FeatureKey; inPlan: boolean; override: boolean | null }[];
  support: { id: string; adminName: string; reason: string; expiresAt: string } | null;
  /** Set when the platform stopped this call center's calls. */
  callingStop: CallingStop | null;
}

export interface Plan extends SavePlan {
  id: string;
  tenantCount: number;
}

export interface InvoiceRow {
  id: string;
  number: string;
  tenantId: string;
  tenantName: string;
  status: InvoiceStatus;
  currency: Currency;
  totalMinor: number;
  paidMinor: number;
  issuedAt: string | null;
  dueAt: string | null;
  overdue: boolean;
}

export interface InvoiceDetail extends InvoiceRow {
  periodStart: string;
  periodEnd: string;
  lines: { id: string; description: string; quantity: number; unitMinor: number }[];
  payments: { id: string; amountMinor: number; method: PaymentMethod; reference: string; receivedAt: string }[];
}

export interface AuditRow {
  id: string;
  action: string;
  actor: string;
  target: string | null;
  tenantName: string | null;
  detail: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}
