import { createHash } from "node:crypto";
import { z } from "zod";
import { clean, clockTime, dateOnly, field, flat, last4 as lastFour, money, payee, sgtDateTime, sgtParts } from "./text";

/**
 * An email template: how one layout of one sender's alerts reads, as data.
 * Code applies it with no AI: the template says which emails it fits (match),
 * where the facts are (one pattern with named groups over the body as one
 * line, and "Label:" fields), and what the email means (direction, kind,
 * internal transfers, skips). The seeded templates (seed-templates.ts) and the
 * ones the AI proposes (extract-ai.ts) use the same format, so a learned
 * layout is read in code from then on.
 */

/** The facts a template captures; a pattern's named groups and fields use these names. */
export const CAPTURES = [
  "money",
  "amount",
  "currency",
  "datetime",
  "date",
  "time",
  "merchant",
  "from",
  "to",
  "details",
  "account",
  "last4",
  "reference",
  "via",
] as const;
export type CaptureName = (typeof CAPTURES)[number];

/**
 * A quantified group that itself holds a quantifier, like (a+)+ or (\w*\s)*:
 * the shape that can backtrack for minutes on a long email. Templates run in
 * the data service, so such a pattern is refused (a lazy group made optional,
 * (?:.*?x)?, is fine).
 */
export function nestedQuantifier(source: string) {
  const open: Array<{ quantified: boolean }> = [];
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === "\\") {
      i++;
      continue;
    }
    if (char === "[") {
      while (i < source.length && source[i] !== "]") i += source[i] === "\\" ? 2 : 1;
      continue;
    }
    if (char === "(") open.push({ quantified: false });
    else if (char === ")") {
      const group = open.pop();
      const next = source[i + 1];
      if (group?.quantified && (next === "+" || next === "*" || next === "{")) return true;
      if (group?.quantified && open.length) open[open.length - 1].quantified = true;
    } else if ((char === "+" || char === "*" || char === "{") && open.length) open[open.length - 1].quantified = true;
  }
  return false;
}

const Regex = z
  .string()
  .min(1)
  .max(600)
  .refine((value) => {
    try {
      new RegExp(value, "i");
      return true;
    } catch {
      return false;
    }
  }, "not a valid regular expression")
  .refine((value) => !nestedQuantifier(value), "a quantified group holding a quantifier, like (a+)+, is too slow");

/** Templates read at most this much of a body. */
export const MAX_TEMPLATE_TEXT = 20000;

const Format = z.string().trim().min(1).max(200);

export const TemplateSpecSchema = z
  .object({
    v: z.literal(1).default(1),
    /** The bank or service, as people call it ("DBS", "UOB"). */
    bank: z.string().trim().min(1).max(60),
    /** What kind of alert: card_purchase, paynow_out, atm_withdrawal… (snake_case). */
    kind: z.string().trim().regex(/^[a-z][a-z0-9_]{1,40}$/),
    /** Higher goes first among one sender's templates. */
    priority: z.number().int().min(-100).max(100).default(0),
    match: z
      .object({
        /** Every one must be found in the body (as one line) or the subject. */
        all: z.array(Regex).max(6).default([]),
        /** At least one must be found, when given. */
        any: z.array(Regex).max(10).default([]),
        /** None may be found. */
        none: z.array(Regex).max(10).default([]),
      })
      .strict()
      .default({}),
    /** Set for a layout that is not a transaction (a notice, a declined card): why it is skipped. */
    skip: z.string().trim().min(1).max(120).optional(),
    /** One pattern over the body as one line, with named groups from CAPTURES. */
    pattern: Regex.optional(),
    /** "Label:" fields: capture name → labels (regex alternatives) to read the value after. */
    fields: z.record(z.enum(CAPTURES), z.array(Regex).min(1).max(4)).default({}),
    /** Money in or out. */
    direction: z.enum(["in", "out"]).default("out"),
    /** The counterparty, from captures: "{to}", "Cash withdrawal". Default "{merchant}". */
    merchant: Format.optional(),
    /** The entry's description. Default: the merchant as written (with any bracket). */
    description: Format.optional(),
    /** Removed from the merchant's end, e.g. " Singapore SGP". */
    merchantStrip: Regex.optional(),
    /** Capture whose "ending 1234" is the card or account (default the last4 capture, else none). */
    last4From: z.enum(CAPTURES).optional(),
    /** The account name, from captures: "{account}", "UOB Card". */
    accountName: Format.optional(),
    /** A transfer between the user's own accounts; when is a regex on the merchant (always when left out). */
    internal: z.object({ reason: z.string().trim().min(1).max(160), when: Regex.optional() }).strict().optional(),
    /** The kind of entry for Fortuna's review: a reversal is a refund. */
    transactionType: z.enum(["purchase", "bill", "subscription", "transfer_to_person", "refund", "reimbursement"]).optional(),
    /** The alert is about the day before the email (a transit total). */
    coversDayBefore: z.boolean().optional(),
  })
  .strict()
  .superRefine((spec, context) => {
    if (spec.skip) return;
    const names = new Set<string>([
      ...Object.keys(spec.fields),
      ...[...(spec.pattern ?? "").matchAll(/\(\?<([a-zA-Z0-9]+)>/g)].map((group) => group[1]),
    ]);
    if (!names.has("money") && !names.has("amount"))
      context.addIssue({ code: "custom", message: "a transaction template needs a money or amount capture" });
    if (!names.has("datetime") && !names.has("date"))
      context.addIssue({ code: "custom", message: "a transaction template needs a datetime or date capture" });
    for (const name of names)
      if (!(CAPTURES as readonly string[]).includes(name))
        context.addIssue({ code: "custom", message: `unknown capture "${name}"; use ${CAPTURES.join(", ")}` });
  });
export type TemplateSpec = z.infer<typeof TemplateSpecSchema>;
export type TemplateSpecInput = z.input<typeof TemplateSpecSchema>;

/** The one email a template reads. */
export type MailInput = {
  sender: string;
  subject: string;
  text: string;
  /** When the email arrived. */
  receivedAt: Date;
};

/** What a template (or the AI) read from an email. */
export type Extraction = {
  kind: string;
  bank: string;
  date: string;
  time: string | null;
  /** alert: the email gave it; email: the email's own time stands in (the alert gave the day only). */
  timeFrom: "alert" | "email" | null;
  amount: number;
  currency: string;
  direction: "in" | "out";
  merchant: string;
  description: string;
  last4: string | null;
  accountName: string | null;
  reference: string | null;
  internal: { reason: string } | null;
  transactionType: TemplateSpec["transactionType"] | null;
  counterpartyDetails: Record<string, string> | null;
  /** A one-unit charge abroad: a pre-authorisation, the real charge follows. */
  hold: boolean;
  coversDay: string | null;
};

export type TemplateResult =
  | { outcome: "transaction"; extraction: Extraction }
  | { outcome: "skip"; reason: string; extraction: Extraction | null }
  | null;

const regex = (source: string) => new RegExp(source, "i");

/** Does the template fit the email? Only the match rules, not the facts. */
export function fits(spec: TemplateSpec, mail: MailInput) {
  const haystack = `${flat(mail.text)}\n${mail.subject}`;
  const found = (source: string) => regex(source).test(haystack);
  if (!spec.match.all.every(found)) return false;
  if (spec.match.any.length && !spec.match.any.some(found)) return false;
  return !spec.match.none.some(found);
}

function captures(spec: TemplateSpec, mail: MailInput) {
  const values: Partial<Record<CaptureName, string>> = {};
  if (spec.pattern) {
    const match = regex(spec.pattern).exec(flat(mail.text));
    if (!match) return null;
    for (const [name, value] of Object.entries(match.groups ?? {}))
      if (value != null && value.trim()) values[name as CaptureName] = value.trim();
  }
  for (const [name, labels] of Object.entries(spec.fields) as Array<[CaptureName, string[]]>) {
    if (values[name]) continue;
    const value = field(mail.text, labels);
    if (value) values[name] = value;
  }
  return values;
}

const fill = (format: string, values: Partial<Record<CaptureName, string>>) => {
  let missing = false;
  const text = format.replace(/\{([a-z0-9]+)\}/gi, (_whole, name: string) => {
    const value = values[name as CaptureName];
    if (!value) missing = true;
    return value ?? "";
  });
  return missing ? null : clean(text);
};

function dayBefore(date: string) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

/** The facts the template captures, or null when it can't read them all. */
function extract(spec: TemplateSpec, mail: MailInput): Extraction | null {
  const values = captures(spec, mail);
  if (!values) return null;
  const amountText = values.money ?? (values.amount ? `${values.currency ?? ""}${values.currency ? " " : ""}${values.amount}` : null);
  let parsed = money(amountText);
  // An amount without a currency (the currency in its own field or nowhere): Singapore dollars.
  if (!parsed && values.amount && !values.currency) parsed = money(`SGD ${values.amount}`);
  if (!parsed) return null;
  const sent = sgtParts(mail.receivedAt);
  let date: string | null = null;
  let time: string | null = null;
  let timeFrom: Extraction["timeFrom"] = null;
  if (values.datetime) {
    const at = sgtDateTime(values.datetime, mail.receivedAt);
    if (at) ({ date, time } = at);
    else date = dateOnly(values.datetime, mail.receivedAt);
  }
  if (!date && values.date) {
    const at = values.time ? null : sgtDateTime(values.date, mail.receivedAt);
    if (at) ({ date, time } = at);
    else date = dateOnly(values.date, mail.receivedAt);
  }
  if (!date) return null;
  if (!time && values.time) time = clockTime(values.time);
  if (time) timeFrom = "alert";
  else if (date === sent.date && !spec.coversDayBefore) {
    // The alert gives the day only and comes within a minute: the email's time stands in.
    time = sent.time;
    timeFrom = "email";
  }
  const rawMerchant = fill(spec.merchant ?? "{merchant}", values);
  if (!rawMerchant) return null;
  const named = payee(rawMerchant);
  let merchant = named.name;
  if (spec.merchantStrip) merchant = clean(merchant.replace(new RegExp(`(?:${spec.merchantStrip})$`, "i"), "")) || merchant;
  const description = (spec.description ? fill(spec.description, values) : null) ?? clean(rawMerchant);
  const last4 = spec.last4From ? lastFour(values[spec.last4From]) : values.last4 && /^\d{4}$/.test(values.last4) ? values.last4 : null;
  const internal = spec.internal && (!spec.internal.when || regex(spec.internal.when).test(rawMerchant)) ? { reason: spec.internal.reason } : null;
  const foreign = parsed.currency !== "SGD";
  return {
    kind: spec.kind,
    bank: spec.bank,
    date,
    time: spec.coversDayBefore ? null : time,
    timeFrom: spec.coversDayBefore ? null : timeFrom,
    amount: parsed.amount,
    currency: parsed.currency,
    direction: spec.direction,
    merchant: merchant.slice(0, 200),
    description: description.slice(0, 500),
    last4,
    accountName: spec.accountName ? fill(spec.accountName, values) : null,
    reference: values.reference ? clean(values.reference, 80) : null,
    internal,
    transactionType: spec.transactionType ?? null,
    counterpartyDetails: named.details,
    hold: foreign && parsed.amount <= 1,
    coversDay: spec.coversDayBefore ? dayBefore(date) : null,
  };
}

/**
 * Applies one template: null when it doesn't fit this email (or can't read
 * the facts it promises), a skip for a layout that isn't a transaction, else
 * the transaction it reads.
 */
export function applyTemplate(spec: TemplateSpec, input: MailInput): TemplateResult {
  const mail = input.text.length > MAX_TEMPLATE_TEXT ? { ...input, text: input.text.slice(0, MAX_TEMPLATE_TEXT) } : input;
  if (!fits(spec, mail)) return null;
  if (spec.skip) return { outcome: "skip", reason: spec.skip, extraction: spec.pattern || Object.keys(spec.fields).length ? extract({ ...spec, skip: undefined }, mail) : null };
  const extraction = extract(spec, mail);
  return extraction ? { outcome: "transaction", extraction } : null;
}

/** The sender's templates in the order they're tried: higher priority first, then the older one. */
export function ordered<T extends { spec: TemplateSpec; createdAt?: Date }>(templates: T[]) {
  return [...templates].sort(
    (a, b) => b.spec.priority - a.spec.priority || (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0),
  );
}

/** The first template that reads the email, with the result. */
export function firstMatch<T extends { spec: TemplateSpec; createdAt?: Date }>(templates: T[], mail: MailInput) {
  for (const template of ordered(templates)) {
    let result: TemplateResult = null;
    try {
      result = applyTemplate(template.spec, mail);
    } catch {
      // A bad template (a pattern that throws) never stops the run: the next one, or the AI, reads it.
      result = null;
    }
    if (result) return { template, result };
  }
  return null;
}

/** A stable hash of a template's rules, to tell two proposals of the same template apart from different ones. */
export function specHash(spec: TemplateSpec) {
  const sorted = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(sorted)
      : value && typeof value === "object"
        ? Object.fromEntries(Object.keys(value as object).sort().map((key) => [key, sorted((value as Record<string, unknown>)[key])]))
        : value;
  return createHash("sha256").update(JSON.stringify(sorted(spec))).digest("hex").slice(0, 32);
}

const norm = (value: string | null | undefined) => (value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Do two readings of one email agree? Amount, currency, date, direction and
 * card must be equal; the merchant may differ in case, spaces and punctuation,
 * or one may contain the other (a bracket the AI left out).
 */
export function agree(left: Pick<Extraction, "amount" | "currency" | "date" | "direction" | "last4" | "merchant">, right: typeof left) {
  const a = norm(left.merchant);
  const b = norm(right.merchant);
  return (
    Math.abs(left.amount - right.amount) < 0.005 &&
    left.currency.toUpperCase() === right.currency.toUpperCase() &&
    left.date === right.date &&
    left.direction === right.direction &&
    (left.last4 ?? null) === (right.last4 ?? null) &&
    Boolean(a && b) &&
    (a === b || a.includes(b) || b.includes(a))
  );
}
