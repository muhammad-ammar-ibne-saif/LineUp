import { HttpStatus } from "@nestjs/common";
import parsePhoneNumber from "libphonenumber-js/max";
import type { Market } from "@callcenter/contracts";
import { AppError } from "../common/errors.js";

/** International form of a typed number, or null when it cannot be a real one. */
export function normalizePhone(input: string, country: Market): string | null {
  // Spreadsheets sometimes store long numbers as 4.155550123E9.
  const text = /^\d+(\.\d+)?E\+?\d+$/i.test(input.trim()) ? String(Number(input)) : input;
  const parsed = parsePhoneNumber(text, country);
  return parsed?.isValid() && !parsed.ext ? parsed.number : null;
}

export function requirePhone(input: string, country: Market): string {
  const number = normalizePhone(input, country);
  if (number) return number;
  throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, "invalid_phone", "Check the phone number", {
    phone: "This is not a valid number for that country",
  });
}

export const displayPhone = (number: string) => parsePhoneNumber(number)?.formatInternational() ?? number;
