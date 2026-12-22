/**
 * Who a SimplyGo sign-in is for: an email, or a Singapore mobile number.
 * Fortuna keeps either in simplygo_connections.email, a number always as
 * +65XXXXXXXX (an "@" never starts with +65 and digits alone, so the two can't
 * be mixed up). What SimplyGo is sent for a number is protocol.ts's business.
 */

export type SignInBy = "email" | "mobile";

const MOBILE = /^\+65[89]\d{7}$/;

export const signInByOf = (account: string): SignInBy => (MOBILE.test(account) ? "mobile" : "email");

/**
 * A Singapore mobile number as typed ("9123 4567", "+65 9123-4567",
 * "6591234567") → +65XXXXXXXX, or null when it isn't one: 8 digits starting
 * with 8 or 9, after an optional 65 or +65.
 */
export function normaliseMobile(raw: string): string | null {
  const digits = /^(?:\+?65)?([89]\d{7})$/.exec(raw.replace(/[\s\-().]/g, ""));
  return digits ? `+65${digits[1]}` : null;
}

/** The number as a status shows it: "+65 •••• 4567". */
export const maskMobile = (account: string) => `+65 •••• ${account.slice(-4)}`;
