import {
  emailSchema,
  nameSchema,
  parseMoney,
  type ImportField,
  type Market,
  type StartImport,
} from "@callcenter/contracts";
import type { NewLead } from "../leads/create-leads.js";
import { normalizePhone } from "../leads/phone.js";

/** Turns one spreadsheet row into a lead, or says in plain words why it cannot be one. */
export function mapRow(cells: string[], mapping: StartImport["mapping"], country: Market): NewLead | { problem: string } {
  const read = (field: ImportField) => (mapping[field] === undefined ? "" : (cells[mapping[field]] ?? "").trim());
  const name = nameSchema.safeParse(read("name") || `${read("firstName")} ${read("lastName")}`);
  if (!name.success) return { problem: "The name is missing or too short" };
  if (!read("phone")) return { problem: "The phone number is missing" };
  const phone = normalizePhone(read("phone"), country);
  if (!phone) return { problem: `"${read("phone").slice(0, 40)}" is not a valid phone number` };

  // Optional details never cost a lead: a bad one is left out.
  const other = read("otherPhone") ? normalizePhone(read("otherPhone"), country) : null;
  const email = emailSchema.safeParse(read("email"));
  const value = parseMoney(read("value").replace(/^[^\d]+/, ""));
  return {
    name: name.data,
    phones: other && other !== phone ? [phone, other] : [phone],
    company: read("company").slice(0, 160) || null,
    email: email.success ? email.data : null,
    valueMinor: value !== null && value <= 100_000_000 ? value : null,
    note: read("note") || null,
  };
}

const HINTS: [ImportField, RegExp][] = [
  ["firstName", /^(first|given)[ _-]?name$|^first$/],
  ["lastName", /^(last|family|sur)[ _-]?name$|^last$/],
  ["otherPhone", /(second|other|alt\w*|home|work|2)[ _-]*(phone|mobile|number|tel)|(phone|mobile|tel)\w*[ _-]*2/],
  ["phone", /phone|mobile|cell|tel|^number$|contact number/],
  ["email", /e-?mail/],
  ["company", /company|business|organi[sz]ation|employer/],
  ["value", /value|amount|budget|price/],
  ["note", /note|comment|remark/],
  ["name", /name|contact|customer|lead/],
];

export function suggestMapping(columns: string[]): Partial<Record<ImportField, number>> {
  const suggested: Partial<Record<ImportField, number>> = {};
  for (const [index, column] of columns.entries()) {
    const field = HINTS.find(([key, hint]) => suggested[key] === undefined && hint.test(column.toLowerCase().trim()));
    if (field) suggested[field[0]] = index;
  }
  // "First name" and "Last name" beat a vague match such as "Lead ID".
  if (suggested.firstName !== undefined && suggested.lastName !== undefined) delete suggested.name;
  return suggested;
}
