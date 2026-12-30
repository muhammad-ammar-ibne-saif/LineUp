import parsePhoneNumber from "libphonenumber-js/max";
import type { Market } from "@callcenter/contracts";
import { AREA_CODE_ZONES } from "./area-codes.js";

export interface NumberPlace {
  /** Empty for countries we do not call, including Caribbean and Channel Islands numbers. */
  market: Market | null;
  /** Premium and other numbers that cost extra or never reach a person. */
  special: boolean;
  zones: readonly string[];
}

const SPECIAL = new Set(["PREMIUM_RATE", "SHARED_COST", "UAN", "PAGER", "VOICEMAIL"]);

export function placeOf(number: string): NumberPlace {
  const parsed = parsePhoneNumber(number);
  const country = parsed?.country;
  const market = parsed?.isValid() && (country === "US" || country === "CA" || country === "GB") ? country : null;
  if (!parsed || !market) return { market: null, special: false, zones: [] };
  return {
    market,
    special: SPECIAL.has(parsed.getType() ?? ""),
    zones: market === "GB" ? ["Europe/London"] : (AREA_CODE_ZONES.get(parsed.nationalNumber.slice(0, 3)) ?? []),
  };
}
