import { z } from "zod";

export const MARKETS = { GB: "United Kingdom", US: "United States", CA: "Canada" } as const;
export type Market = keyof typeof MARKETS;
export const marketSchema = z.enum(["GB", "US", "CA"]);

export const CURRENCIES = ["USD", "GBP", "CAD"] as const;
export type Currency = (typeof CURRENCIES)[number];
export const MARKET_CURRENCY: Record<Market, Currency> = { GB: "GBP", US: "USD", CA: "CAD" };
export const currencySchema = z.enum(CURRENCIES);

export const idSchema = z.uuid();
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address").max(254));
export const nameSchema = z.string().trim().min(2, "Use at least 2 characters").max(120);
export const passwordSchema = z
  .string()
  .min(12, "Use at least 12 characters")
  .max(128, "Use at most 128 characters");

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/, "Use 3 to 48 letters, numbers or hyphens");

export const timezoneSchema = z.string().refine((value) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, "Choose a valid timezone");

/** Money is always whole minor units (cents, pence). Never a float. */
export const minorUnitsSchema = z.int().min(0).max(100_000_000);

export const pageSchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.string().max(30).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export type PageQuery = z.infer<typeof pageSchema>;
export const PAGE_SIZE = 25;

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ApiError {
  code: string;
  message: string;
  requestId: string;
  fields?: Record<string, string>;
}

export function formatMoney(minor: number, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(minor / 100);
}

/** Parses "1,250.50" to 125050 without floating point. Returns null when it is not a money amount. */
export function parseMoney(input: string): number | null {
  const match = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  return Number(match[1]!.replaceAll(",", "")) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}
