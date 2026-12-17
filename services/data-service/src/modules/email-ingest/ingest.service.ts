import { Prisma, type EmailTemplate } from "@prisma/client";
import { ALL_ROWS } from "../../lib/ledger-scope";
import prisma from "../../lib/prisma";
import { AssistantEntries, type EmailDiscovery, type EntryActor } from "../transactions/assistant-entries.service";
import { CreateEntrySchema, type CreateEntryInput } from "../transactions/assistant-entries";
import { SEED_BANKS, SEED_TEMPLATES } from "./seed-templates";
import { AiUnavailable, requestExtraction, type AiUsage, type ExtractRequest, type ExtractResponse } from "./extract-ai";
import { agree, applyTemplate, firstMatch, specHash, TemplateSpecSchema, type Extraction, type TemplateSpec } from "./templates";
import { bodyVerdict } from "./filter";
import { forwardedSender, sgtParts } from "./text";

/**
 * One email through Fortuna's reader: the filter, the user's templates (code,
 * no AI), and for a layout no template reads, one AI extraction that also
 * proposes a template. Entries are written like the assistant's
 * (AssistantEntries.upsert: sources and channels, classification, the review
 * queue, questions), with the externalId twee-bank-alerts uses for the same
 * email, so the two can run side by side without duplicates.
 *
 * Learning: a proposed template is kept as a candidate only when it reads the
 * email it came from the way the AI did. Each later email it fits is still
 * read by the AI; when PROMOTE_AFTER readings agree it becomes active and
 * reads that layout in code from then on. An active template whose kind of
 * email the AI had to read instead is marked broken; the template learned in
 * its place retires it (kept, so it can be rolled back). An active template's
 * entries carry a check question until TRUST_AFTER of them were reviewed
 * without a correction; seeds start trusted.
 */

export const EMAIL_ACTOR: EntryActor = { actorType: "email_reader" };
/** Readings that must agree before a candidate template reads in code. */
export const PROMOTE_AFTER = 3;
/** Disagreements that reject a candidate. */
export const REJECT_AFTER = 2;
/** Reviewed entries without a correction before a learned template's entries skip the check question. */
export const TRUST_AFTER = 10;
/** AI attempts for one email before it is given up. */
export const MAX_ATTEMPTS = 4;

export const externalIdFor = (gmailId: string) => `email:${gmailId}@gmail-id`;

export type IncomingMail = {
  /** Gmail's message id in hex (the Gmail API's id). */
  gmailId: string;
  uid: number | null;
  messageId: string | null;
  sender: string;
  subject: string;
  receivedAt: Date;
  text: string;
};

export type Extract = (userId: string, input: ExtractRequest) => Promise<ExtractResponse>;

export type MailOutcome =
  | "seen"
  | "ignored"
  | "filtered"
  | "existing"
  | "written"
  | "skipped"
  | "not_transaction"
  | "waiting_ai"
  | "failed";

type Template = EmailTemplate & { spec: TemplateSpec };

/** What one run knows: the user's sources, templates and ignored senders. */
export type IngestContext = {
  userId: string;
  sourceSenders: Set<string>;
  disabledSenders: Set<string>;
  templates: Template[];
  ignored: Set<string>;
  /** Set once the AI is found unavailable in this run: the rest wait for the next run. */
  aiDown: string | null;
};

const lower = (value: string) => value.trim().toLowerCase();

/** Seeds the user's templates from bank_alerts.py's layouts, once. */
export async function ensureSeeded(userId: string) {
  const state = await prisma.emailIngestState.upsert({ where: { userId }, create: { userId }, update: {} });
  if (state.seededAt) return;
  const now = new Date();
  await prisma.emailTemplate.createMany({
    data: SEED_TEMPLATES.map((seed) => {
      const spec = TemplateSpecSchema.parse(seed.spec);
      return {
        userId,
        key: seed.key,
        senders: seed.senders,
        bank: spec.bank,
        kind: spec.kind,
        status: "active",
        origin: "seed",
        spec: spec as unknown as Prisma.InputJsonValue,
        specHash: specHash(spec),
        samples: 0,
        trusted: true,
        promotedAt: now,
      };
    }),
    skipDuplicates: true,
  });
  await prisma.emailIngestState.update({ where: { userId }, data: { seededAt: now } });
}

export async function loadContext(userId: string): Promise<IngestContext> {
  const [sources, templates, state] = await Promise.all([
    prisma.transactionSource.findMany({ where: { userId, kind: "email" }, select: { senders: true, enabled: true } }),
    prisma.emailTemplate.findMany({ where: { userId, status: { in: ["active", "broken", "candidate"] } }, orderBy: { createdAt: "asc" } }),
    prisma.emailIngestState.findUnique({ where: { userId }, select: { ignoredSenders: true } }),
  ]);
  const enabled = new Set(sources.filter((source) => source.enabled).flatMap((source) => source.senders.map(lower)));
  const disabled = new Set(
    sources.filter((source) => !source.enabled).flatMap((source) => source.senders.map(lower)).filter((sender) => !enabled.has(sender)),
  );
  return {
    userId,
    sourceSenders: enabled,
    disabledSenders: disabled,
    templates: templates.flatMap((row) => {
      const spec = TemplateSpecSchema.safeParse(row.spec);
      return spec.success ? [{ ...row, spec: spec.data }] : [];
    }),
    ignored: new Set((state?.ignoredSenders ?? []).map(lower)),
    aiDown: null,
  };
}

/** Senders whose mail always passes the filter: enabled sources' senders, and senders with active templates. */
export function isKnownSender(context: IngestContext, sender: string) {
  const address = lower(sender);
  return (
    context.sourceSenders.has(address) ||
    context.templates.some((template) => template.status !== "candidate" && template.senders.includes(address))
  );
}

/** The bank's own sender: the sender, or for an alert forwarded from elsewhere, the address it was forwarded from. */
export function bankSender(context: IngestContext, mail: Pick<IncomingMail, "sender" | "text">) {
  const sender = lower(mail.sender);
  if (isKnownSender(context, sender)) return { sender, forwarded: false };
  const original = forwardedSender(mail.text);
  if (original && isKnownSender(context, original)) return { sender: original, forwarded: true };
  return { sender, forwarded: false };
}

const ofSender = (context: IngestContext, sender: string, statuses: string[]) =>
  context.templates.filter((template) => statuses.includes(template.status) && template.senders.includes(sender));

function facts(extraction: Extraction | null) {
  if (!extraction) return Prisma.DbNull;
  return {
    kind: extraction.kind,
    bank: extraction.bank,
    date: extraction.date,
    time: extraction.time,
    amount: extraction.amount,
    currency: extraction.currency,
    direction: extraction.direction,
    merchant: extraction.merchant,
    last4: extraction.last4,
    ...(extraction.coversDay ? { coversDay: extraction.coversDay } : {}),
  } satisfies Prisma.InputJsonValue;
}

type Recorded = {
  status: MailOutcome;
  reason?: string | null;
  extraction?: Extraction | null;
  extractedBy?: "template" | "ai" | null;
  templateId?: string | null;
  transactionId?: string | null;
  usage?: AiUsage | null;
  attempt?: boolean;
};

/** Keeps what became of the email (never its body), with the AI call's cost. */
async function record(userId: string, mail: IncomingMail, sender: string, outcome: Recorded) {
  const data = {
    uid: mail.uid,
    sender,
    subject: mail.subject.slice(0, 300),
    receivedAt: mail.receivedAt,
    status: outcome.status,
    reason: outcome.reason?.slice(0, 300) ?? null,
    extractedBy: outcome.extractedBy ?? null,
    templateId: outcome.templateId ?? null,
    transactionId: outcome.transactionId ?? null,
    facts: facts(outcome.extraction ?? null),
    ...(outcome.usage
      ? {
          aiProvider: outcome.usage.provider,
          aiModel: outcome.usage.model.slice(0, 80),
          aiInputTokens: outcome.usage.inputTokens,
          aiOutputTokens: outcome.usage.outputTokens,
          aiCostUsd: outcome.usage.costUsd,
          aiMs: outcome.usage.ms,
        }
      : {}),
  };
  await prisma.emailMessage.upsert({
    where: { userId_gmailId: { userId, gmailId: mail.gmailId } },
    create: { userId, gmailId: mail.gmailId, externalId: externalIdFor(mail.gmailId), attempts: outcome.attempt ? 1 : 0, ...data },
    update: { ...data, ...(outcome.attempt ? { attempts: { increment: 1 } } : {}) },
  });
  return outcome.status;
}

/** The check question on an entry read by a template that hasn't earned trust yet, or by the AI. */
function checkQuestion(by: "ai" | "template", bank: string) {
  return {
    field: "other" as const,
    prompt:
      by === "ai"
        ? `Fortuna's AI read this from a ${bank} email it had no template for. Are the amount, date and merchant right?`
        : `Fortuna read this with a ${bank} email template it learned recently. Are the amount, date and merchant right?`,
    options: [
      { id: "extraction_ok", label: "Yes, it's right" },
      { id: "extraction_wrong", label: "Something's wrong (I'll fix it)" },
    ],
    allowOther: false,
  };
}

/** The create_transaction fields for what was read. */
export function entryInput(
  mail: IncomingMail,
  sender: string,
  forwarded: boolean,
  extraction: Extraction,
  by: { kind: "template"; template: Pick<EmailTemplate, "id" | "trusted" | "origin"> } | { kind: "ai"; reason: string },
): CreateEntryInput {
  const foreign = extraction.currency !== "SGD";
  const metadata: Record<string, unknown> = {
    source: "email",
    extractedBy: by.kind === "ai" ? "model" : "template",
    reader: "fortuna",
    bank: extraction.bank,
    alertType: extraction.kind,
    emailSubject: mail.subject.slice(0, 300),
    emailMessageId: mail.messageId,
    gmailId: mail.gmailId,
    emailReceivedAt: mail.receivedAt.toISOString(),
    ...(by.kind === "template" ? { emailTemplateId: by.template.id } : {}),
    ...(extraction.reference ? { reference: extraction.reference } : {}),
    ...(extraction.timeFrom ? { timeFrom: extraction.timeFrom } : {}),
    ...(extraction.counterpartyDetails ? { counterpartyDetails: extraction.counterpartyDetails } : {}),
    ...(forwarded ? { forwarded: true, forwardedBy: lower(mail.sender) } : {}),
    ...(extraction.internal ? { internalHint: extraction.internal.reason } : {}),
    ...(extraction.hold ? { preAuthorisationHold: true } : {}),
    ...(extraction.transactionType === "refund" && extraction.kind === "reversal"
      ? { reverses: { date: extraction.date, amount: extraction.amount, currency: extraction.currency, merchant: extraction.merchant, last4: extraction.last4 } }
      : {}),
  };
  const needsCheck = by.kind === "ai" || !by.template.trusted;
  const questions = [
    ...(needsCheck ? [checkQuestion(by.kind, extraction.bank)] : []),
    ...(extraction.hold
      ? [
          {
            field: "other" as const,
            prompt: "This looks like a pre-authorisation; the real charge comes later. Keep it?",
            options: [
              { id: "keep_until_statement", label: "Keep it until the statement" },
              { id: "real_charge", label: "It's the real charge" },
            ],
          },
        ]
      : []),
  ];
  const reason =
    by.kind === "ai"
      ? `Read from the ${extraction.bank} email by Fortuna's AI (${by.reason || "no template for this layout"})`
      : `Read from the ${extraction.bank} email by Fortuna's ${extraction.kind.replace(/_/g, " ")} template`;
  return CreateEntrySchema.parse({
    externalId: externalIdFor(mail.gmailId),
    sender,
    date: extraction.date,
    ...(extraction.time ? { time: extraction.time } : {}),
    description: extraction.description || extraction.merchant,
    ...(foreign
      ? { originalCurrency: extraction.currency, originalAmount: extraction.amount, direction: extraction.direction }
      : { [extraction.direction === "in" ? "amountIn" : "amountOut"]: extraction.amount, currency: "SGD" }),
    // A card or account the email names; without one, the sender's source books it. The account's name only
    // travels with the card (alone it would override the source).
    ...(extraction.last4 ? { card: { last4: extraction.last4 }, ...(extraction.accountName ? { accountName: extraction.accountName } : {}) } : {}),
    metadata,
    decision: {
      merchant: extraction.merchant,
      ...(extraction.internal
        ? { transactionType: "internal", confidence: 0.9, reason: `${reason}: ${extraction.internal.reason}` }
        : { reason, ...(extraction.transactionType ? { transactionType: extraction.transactionType } : {}) }),
    },
    ...(questions.length ? { questions } : {}),
  });
}

/** Does Fortuna already have this email's entry (Hermes's job wrote it, or an earlier run did)? */
async function alreadyInFortuna(userId: string, externalId: string) {
  const [report, transaction] = await Promise.all([
    prisma.transactionSourceReport.findUnique({ where: { userId_externalId: { userId, externalId } }, select: { transactionId: true } }),
    prisma.transaction.findFirst({ where: { userId, externalId }, select: { id: true } }),
  ]);
  if (!report && !transaction) return null;
  return { transactionId: transaction?.id ?? report?.transactionId ?? null };
}

async function writeEntry(
  context: IngestContext,
  mail: IncomingMail,
  sender: string,
  forwarded: boolean,
  extraction: Extraction,
  by: Parameters<typeof entryInput>[4],
) {
  const discovery: EmailDiscovery = {
    sender,
    bank: extraction.bank,
    knownSender: context.sourceSenders.has(sender),
  };
  const result = await AssistantEntries.upsert(
    context.userId,
    entryInput(mail, sender, forwarded, extraction, by),
    EMAIL_ACTOR,
    false,
    { discovery },
  );
  return result.transaction?.id ?? null;
}

// ── Learning ─────────────────────────────────────────────────────────────

async function promote(context: IngestContext, template: Template) {
  const now = new Date();
  // The layout it reads replaces any broken template of the sender's same kind of email.
  const broken = ofSender(context, template.senders[0], ["broken"]).filter((item) => item.kind === template.kind);
  await prisma.$transaction([
    prisma.emailTemplate.update({
      where: { id: template.id },
      data: { status: "active", promotedAt: now, replacesId: broken[broken.length - 1]?.id ?? template.replacesId },
    }),
    ...broken.map((item) =>
      prisma.emailTemplate.update({
        where: { id: item.id },
        data: { status: "retired", retiredAt: now, note: "Replaced by a template learned from newer emails" },
      }),
    ),
  ]);
  template.status = "active";
  for (const item of broken) item.status = "retired";
}

/**
 * The AI read an email a candidate template also fits: agreeing readings move
 * the candidate towards active, disagreeing ones towards rejected.
 */
async function judgeCandidate(context: IngestContext, candidate: Template, reading: Extraction | null, ai: Extraction | null) {
  const agreed = Boolean(reading && ai && agree(reading, ai));
  if (agreed) {
    candidate.samples += 1;
    await prisma.emailTemplate.update({ where: { id: candidate.id }, data: { samples: { increment: 1 } } });
    if (candidate.samples >= PROMOTE_AFTER) await promote(context, candidate);
    return;
  }
  candidate.disagreements += 1;
  const rejected = candidate.disagreements >= REJECT_AFTER;
  await prisma.emailTemplate.update({
    where: { id: candidate.id },
    data: {
      disagreements: { increment: 1 },
      ...(rejected ? { status: "rejected", retiredAt: new Date(), note: "Its readings disagreed with the AI's" } : {}),
    },
  });
  if (rejected) candidate.status = "rejected";
}

/** Keeps the AI's proposed template as a candidate when it reads this email the way the AI did. */
async function keepProposal(context: IngestContext, sender: string, mail: IncomingMail, spec: TemplateSpec, ai: Extraction) {
  const own = applyTemplate(spec, { ...mail, sender });
  if (own?.outcome !== "transaction" || !agree(own.extraction, ai)) return "it read this email differently";
  const hash = specHash(spec);
  const existing = await prisma.emailTemplate.findUnique({ where: { userId_specHash: { userId: context.userId, specHash: hash } } });
  if (existing) return existing.status === "rejected" ? "the same template was rejected before" : null;
  const created = await prisma.emailTemplate.create({
    data: {
      userId: context.userId,
      senders: [sender],
      bank: spec.bank,
      kind: spec.kind,
      status: "candidate",
      origin: "ai",
      spec: spec as unknown as Prisma.InputJsonValue,
      specHash: hash,
      samples: 1,
    },
  });
  const template = { ...created, spec };
  context.templates.push(template);
  if (template.samples >= PROMOTE_AFTER) await promote(context, template);
  return null;
}

/** The sender's active templates of this kind didn't read an email of their kind: they're broken. */
async function markBroken(context: IngestContext, sender: string, kind: string) {
  const stale = ofSender(context, sender, ["active"]).filter((template) => template.kind === kind);
  if (!stale.length) return;
  await prisma.emailTemplate.updateMany({
    where: { id: { in: stale.map((template) => template.id) } },
    data: { status: "broken", brokenAt: new Date() },
  });
  for (const template of stale) template.status = "broken";
}

// ── One email ────────────────────────────────────────────────────────────

/**
 * Processes one email. Never throws for the email's content; a failure to
 * write is recorded and tried again on a later run.
 */
export async function processMail(context: IngestContext, mail: IncomingMail, extract: Extract = requestExtraction): Promise<MailOutcome> {
  const { userId } = context;
  const done = await prisma.emailMessage.findUnique({
    where: { userId_gmailId: { userId, gmailId: mail.gmailId } },
    select: { status: true, attempts: true },
  });
  // An email waiting for the AI is tried again; a failed one a few times.
  if (done && done.status !== "waiting_ai" && !(done.status === "failed" && done.attempts < MAX_ATTEMPTS)) return "seen";
  const { sender, forwarded } = bankSender(context, mail);
  if (context.ignored.has(sender) || context.ignored.has(lower(mail.sender))) return "ignored";
  // A source the user turned off: its emails aren't wanted.
  if (context.disabledSenders.has(sender)) return "filtered";
  const known = isKnownSender(context, sender);
  if (!known && !bodyVerdict(mail).pass) return "filtered";

  const externalId = externalIdFor(mail.gmailId);
  const existing = await alreadyInFortuna(userId, externalId);
  if (existing) return record(userId, mail, sender, { status: "existing", reason: "already in Fortuna", transactionId: existing.transactionId });

  const input = { ...mail, sender };
  // Active (and broken, in case it was a one-off) templates read in code.
  const match = firstMatch(ofSender(context, sender, ["active", "broken"]), input);
  if (match?.result) {
    const template = match.template;
    await prisma.emailTemplate.update({
      where: { id: template.id },
      data: { matches: { increment: 1 }, lastMatchedAt: new Date(), ...(template.status === "broken" ? { status: "active", brokenAt: null } : {}) },
    });
    if (template.status === "broken") template.status = "active";
    if (match.result.outcome === "skip")
      return record(userId, mail, sender, { status: "skipped", reason: match.result.reason, extraction: match.result.extraction, extractedBy: "template", templateId: template.id });
    try {
      const transactionId = await writeEntry(context, mail, sender, forwarded, match.result.extraction, { kind: "template", template });
      return record(userId, mail, sender, { status: "written", extraction: match.result.extraction, extractedBy: "template", templateId: template.id, transactionId });
    } catch (error) {
      return record(userId, mail, sender, { status: "failed", reason: writeError(error), extraction: match.result.extraction, extractedBy: "template", templateId: template.id, attempt: true });
    }
  }

  // No template reads it: the AI does, once. A candidate that fits is judged against it.
  if (context.aiDown) return record(userId, mail, sender, { status: "waiting_ai", reason: context.aiDown });
  const candidate = firstMatch(ofSender(context, sender, ["candidate"]), input);
  let response: ExtractResponse;
  try {
    response = await extract(userId, {
      sender,
      subject: mail.subject,
      receivedAt: `${sgtParts(mail.receivedAt).date} ${sgtParts(mail.receivedAt).time}`,
      text: mail.text,
      knownKinds: [...new Set(context.templates.filter((template) => template.senders.includes(sender)).map((template) => template.kind))],
    });
  } catch (error) {
    if (error instanceof AiUnavailable) {
      context.aiDown = error.message;
      return record(userId, mail, sender, { status: "waiting_ai", reason: error.message });
    }
    return record(userId, mail, sender, { status: "failed", reason: "The AI call failed", attempt: true });
  }
  const { reading, usage } = response;
  if (!reading) return record(userId, mail, sender, { status: "failed", reason: "The AI's answer wasn't readable", usage, attempt: true });

  // A known sender's kind of email its active template should have read: that template is broken.
  if (known && reading.isTransaction && reading.transaction) await markBroken(context, sender, reading.transaction.kind);
  const candidateReading =
    candidate?.result?.outcome === "transaction" ? candidate.result.extraction : null;
  if (candidate) await judgeCandidate(context, candidate.template, candidateReading, reading.transaction);

  if (!reading.isTransaction || !reading.transaction)
    return record(userId, mail, sender, { status: "not_transaction", reason: reading.reason || "Not a transaction", extractedBy: "ai", usage });

  const ai = reading.transaction;
  let note: string | null = reading.templateError ? `No template kept: ${reading.templateError}` : null;
  if (reading.template) {
    const why = await keepProposal(context, sender, input, reading.template, ai).catch(() => "it couldn't be saved");
    if (why) note = `No template kept: ${why}`;
  }
  try {
    const transactionId = await writeEntry(context, mail, sender, forwarded, ai, { kind: "ai", reason: reading.reason });
    return record(userId, mail, sender, { status: "written", reason: note, extraction: ai, extractedBy: "ai", transactionId, usage });
  } catch (error) {
    return record(userId, mail, sender, { status: "failed", reason: writeError(error), extraction: ai, extractedBy: "ai", usage, attempt: true });
  }
}

function writeError(error: unknown) {
  const message = error instanceof Error ? error.message : "unknown error";
  return `Couldn't write the entry: ${message.replace(/\s+/g, " ").slice(0, 200)}`;
}

// ── Trust ────────────────────────────────────────────────────────────────

const day = (value: Date) => value.toISOString().slice(0, 10);

/**
 * Was the reviewed entry corrected? Its amount or date differ from what the
 * template read, the check question was answered "something's wrong", or the
 * entry was deleted.
 */
export function corrected(
  read: { date?: string; amount?: number; currency?: string },
  entry: { date: Date; amountIn: unknown; amountOut: unknown; originalAmount: unknown; originalCurrency: string | null; metadata: unknown } | null,
) {
  if (!entry) return true;
  const answers = (entry.metadata as { answers?: Array<{ answer?: string }> } | null)?.answers ?? [];
  if (answers.some((answer) => answer?.answer === "extraction_wrong")) return true;
  const amount = read.currency && read.currency !== "SGD" ? Number(entry.originalAmount) : Number(entry.amountOut ?? entry.amountIn);
  if (read.amount != null && Math.abs(amount - read.amount) >= 0.005) return true;
  return Boolean(read.date && read.date !== day(entry.date));
}

/**
 * A learned template becomes trusted once its latest TRUST_AFTER reviewed
 * entries had no correction; a correction among them takes the trust away.
 * Returns each active template's clean and corrected counts.
 */
export async function refreshTrust(userId: string) {
  const templates = await prisma.emailTemplate.findMany({
    where: { userId, status: { in: ["active", "broken"] } },
    select: { id: true, trusted: true, origin: true },
  });
  const counts = new Map<string, { clean: number; corrected: number }>();
  for (const template of templates) {
    const messages = await prisma.emailMessage.findMany({
      where: { userId, templateId: template.id, status: "written", transactionId: { not: null } },
      orderBy: [{ receivedAt: "desc" }, { createdAt: "desc" }],
      take: 200,
      select: { transactionId: true, facts: true },
    });
    const entries = await prisma.transaction.findMany({
      // A message's entry may have been split since: the original keeps what the message said.
      where: { userId, ...ALL_ROWS, id: { in: messages.map((message) => message.transactionId!) } },
      select: { id: true, reviewStatus: true, date: true, amountIn: true, amountOut: true, originalAmount: true, originalCurrency: true, metadata: true },
    });
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const verdicts = messages
      .filter((message) => !byId.has(message.transactionId!) || byId.get(message.transactionId!)!.reviewStatus === "reviewed")
      .map((message) => corrected((message.facts ?? {}) as { date?: string; amount?: number; currency?: string }, byId.get(message.transactionId!) ?? null));
    const tally = { clean: verdicts.filter((bad) => !bad).length, corrected: verdicts.filter(Boolean).length };
    counts.set(template.id, tally);
    const latest = verdicts.slice(0, TRUST_AFTER);
    const trusted =
      template.origin === "seed" && !latest.some(Boolean)
        ? true
        : latest.length >= TRUST_AFTER && !latest.some(Boolean);
    if (trusted !== template.trusted)
      await prisma.emailTemplate.update({ where: { id: template.id }, data: { trusted } });
  }
  return counts;
}

/** The bank a sender belongs to, for words: a template's, else the seed list's. */
export function bankOf(context: IngestContext, sender: string) {
  return context.templates.find((template) => template.senders.includes(sender))?.bank ?? SEED_BANKS[sender] ?? null;
}
