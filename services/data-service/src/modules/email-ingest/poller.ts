import { Prisma, type PrismaClient } from "@prisma/client";
import prisma from "../../lib/prisma";
import {
  findTextPart,
  imapflowFactory,
  MailConnectionService,
  MAX_BODY_BYTES,
  readLimited,
  type ImapFactory,
  type ReadOnlyImap,
} from "../chat/mail/gmail";
import { bodyText } from "./text";
import { envelopeVerdict } from "./filter";
import {
  ensureSeeded,
  isKnownSender,
  loadContext,
  processMail,
  refreshTrust,
  type Extract,
  type IncomingMail,
  type MailOutcome,
} from "./ingest.service";
import { requestExtraction } from "./extract-ai";

/**
 * The poller: every 5 minutes, each user's new mail since the last checkpoint
 * (Gmail's All Mail, by IMAP UID) through the read-only Gmail connection
 * (chat/mail/gmail.ts: EXAMINE only, a client that can't change anything).
 * The first run, or a mailbox whose UIDVALIDITY changed, reads the last
 * FIRST_RUN_DAYS days. A lease on the user's state keeps it to one run at a
 * time across processes. Nothing from a body is logged.
 */

export const FIRST_RUN_DAYS = 3;
/** Emails read per run at most; the rest wait for the next run. */
export const RUN_LIMIT = 300;
/** Emails waiting for the AI are tried again while they're this recent. */
export const RETRY_DAYS = 7;
const LEASE_MS = 10 * 60 * 1000;
const MAILBOX_CHECK_EVERY_MS = 24 * 3600 * 1000;
const DAY_MS = 86400000;

export type RunCounts = Partial<Record<MailOutcome, number>> & { read: number; retried: number };

export type PollResult =
  | { status: "paused" | "not_connected" | "busy" }
  | { status: "ok"; counts: RunCounts; lastUid: number | null }
  | { status: "error"; error: string };

export type MailboxCheck = { status: "ok" | "mismatch" | "unverified"; detail: string; address: string; checkedAt: string };

/** Gmail's X-GM-MSGID (decimal) as the Gmail API's id (hex). */
export const gmailIdOf = (emailId: string) => BigInt(emailId).toString(16);

/** A run's error for the settings page, without anything from a message. */
function runError(error: unknown) {
  const e = error as { authenticationFailed?: boolean; status?: number; message?: string };
  if (e?.authenticationFailed) return "Gmail rejected the saved app password. Enter a new app password in Settings › Connections › Gmail.";
  // The mailbox's own errors are written for the AI; the settings page shows what the user should do.
  if (e?.status === 409 && /app password/i.test(e.message ?? ""))
    return "Fortuna can't open the saved Gmail app password. Enter it again in Settings › Connections › Gmail.";
  if (e?.status === 409 && /no mailbox/i.test(e.message ?? "")) return "Gmail isn't connected. Connect it in Settings › Connections › Gmail.";
  if (typeof e?.status === "number" && e.message) return e.message.slice(0, 200);
  return "Could not read Gmail. It will be tried again in 5 minutes.";
}

/** Takes the user's lease, or false when another run holds it. */
async function takeLease(db: PrismaClient, userId: string, now: Date) {
  await db.emailIngestState.upsert({ where: { userId }, create: { userId }, update: {} });
  const taken = await db.emailIngestState.updateMany({
    where: { userId, OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] },
    data: { leaseUntil: new Date(now.getTime() + LEASE_MS) },
  });
  return taken.count === 1;
}

async function readMail(client: ReadOnlyImap, uid: number) {
  const message = await client.fetchOne(String(uid), { uid: true, envelope: true, bodyStructure: true, internalDate: true }, { uid: true });
  if (!message) return null;
  return message;
}

async function readBody(client: ReadOnlyImap, uid: number, structure: Parameters<typeof findTextPart>[0]) {
  const part = findTextPart(structure);
  if (!part || (part.size ?? 0) > MAX_BODY_BYTES) return null;
  const download = await client.download(String(uid), part.part || "1", { uid: true, maxBytes: MAX_BODY_BYTES });
  if (!download.content) return null;
  const raw = await readLimited(download.content);
  return part.type === "text/plain" ? bodyText({ plain: raw }) : bodyText({ html: raw });
}

/**
 * Is the connected mailbox the one bank alerts go to? Yes when an email
 * Hermes's job wrote into Fortuna is in it (by its Gmail id), or when a known
 * bank sender mailed it in the last 30 days.
 */
export async function checkMailbox(
  db: PrismaClient,
  client: ReadOnlyImap,
  userId: string,
  address: string,
  senders: string[],
  now: Date,
): Promise<MailboxCheck> {
  const checked = { address, checkedAt: now.toISOString() };
  const written = await db.transaction.findMany({
    where: { userId, externalId: { startsWith: "email:", endsWith: "@gmail-id" } },
    orderBy: { createdAt: "desc" },
    take: 3,
    select: { externalId: true },
  });
  for (const row of written) {
    const hex = /^email:([0-9a-f]+)@gmail-id$/.exec(row.externalId ?? "")?.[1];
    if (!hex) continue;
    const found = await client.search({ emailId: BigInt(`0x${hex}`).toString() }, { uid: true }).catch(() => [] as number[]);
    if (found && found.length) return { status: "ok", detail: "The bank alert emails already in Fortuna are in this mailbox", ...checked };
  }
  const since = new Date(now.getTime() - 30 * DAY_MS);
  for (const sender of senders.slice(0, 12)) {
    const found = await client.search({ from: sender, since }, { uid: true }).catch(() => [] as number[]);
    if (found && found.length) return { status: "ok", detail: `Alerts from ${sender} arrive in this mailbox`, ...checked };
  }
  if (written.length)
    return {
      status: "mismatch",
      detail: `The bank alert emails already in Fortuna aren't in ${address}, and none of your banks' senders mailed it in 30 days. Is this the mailbox the alerts go to?`,
      ...checked,
    };
  return {
    status: senders.length ? "mismatch" : "unverified",
    detail: senders.length
      ? `None of your banks' senders (${senders.slice(0, 3).join(", ")}${senders.length > 3 ? "…" : ""}) mailed ${address} in 30 days. Is this the mailbox the alerts go to?`
      : "No email sources yet, so the mailbox can't be checked against them",
    ...checked,
  };
}

/** One run for one user. Never throws; errors are kept on the user's state. */
export async function pollUser(
  userId: string,
  deps: { db?: PrismaClient; factory?: ImapFactory; extract?: Extract; now?: Date } = {},
): Promise<PollResult> {
  const db = deps.db ?? prisma;
  const now = deps.now ?? new Date();
  const state = await db.emailIngestState.findUnique({ where: { userId } });
  if (state?.paused) return { status: "paused" };
  const connection = await db.mailConnection.findUnique({ where: { userId }, select: { address: true } });
  if (!connection) return { status: "not_connected" };
  if (!(await takeLease(db, userId, now))) return { status: "busy" };
  const counts: RunCounts = { read: 0, retried: 0 };
  const count = (outcome: MailOutcome) => (counts[outcome] = (counts[outcome] ?? 0) + 1);
  let client: ReadOnlyImap | null = null;
  try {
    await ensureSeeded(userId);
    const context = await loadContext(userId);
    client = await new MailConnectionService(db, deps.factory ?? imapflowFactory).client(userId);
    await client.connect();
    const boxes = await client.list();
    const mailbox = boxes.find((box) => box.specialUse === "\\All")?.path || "INBOX";
    const info = ((await client.mailboxOpen(mailbox, { readOnly: true })) ?? {}) as { uidValidity?: bigint | number; uidNext?: number };
    const uidValidity = info.uidValidity != null ? String(info.uidValidity) : null;

    // Is this the mailbox the alerts go to? Checked once a day, and reported, never blocking.
    const lastCheck = state?.mailboxCheck as MailboxCheck | null | undefined;
    let mailboxCheck: MailboxCheck | undefined;
    if (!lastCheck || lastCheck.address !== connection.address || now.getTime() - Date.parse(lastCheck.checkedAt) > MAILBOX_CHECK_EVERY_MS)
      mailboxCheck = await checkMailbox(db, client, userId, connection.address, [...context.sourceSenders].sort(), now);

    // New mail since the checkpoint; the first run (or a renumbered mailbox) reads the last few days.
    const fresh = !state?.lastUid || !uidValidity || state.uidValidity !== uidValidity;
    const found = fresh
      ? await client.search({ since: new Date(now.getTime() - FIRST_RUN_DAYS * DAY_MS) }, { uid: true })
      : await client.search({ uid: `${state!.lastUid! + 1}:*` }, { uid: true });
    const floor = fresh ? 0 : state!.lastUid!;
    const uids = [...new Set(found || [])].filter((uid) => uid > floor).sort((a, b) => a - b).slice(0, RUN_LIMIT);
    // With nothing new on a first run, start from the mailbox's end.
    let lastUid: number | null = fresh ? (uids.length || !info.uidNext ? null : info.uidNext - 1) : floor;

    // Gmail's Promotions, Social and Forums tabs drop out before any body is read (unless a known sender).
    let promotional = new Set<number>();
    if (uids.length) {
      const range = `${uids[0]}:${uids[uids.length - 1]}`;
      const promo = await client
        .search({ uid: range, gmraw: "category:promotions OR category:social OR category:forums" }, { uid: true })
        .catch(() => [] as number[]);
      promotional = new Set(promo || []);
    }

    const read = async (uid: number): Promise<MailOutcome | null> => {
      const message = await readMail(client!, uid);
      if (!message?.emailId) return null;
      const sender = (message.envelope?.from?.[0]?.address ?? "").toLowerCase();
      const subject = (message.envelope?.subject ?? "").slice(0, 1000);
      const receivedAt = new Date(message.internalDate || message.envelope?.date || now);
      const known = isKnownSender(context, sender);
      if (context.ignored.has(sender)) return "ignored";
      if (envelopeVerdict({ sender, subject, promotional: promotional.has(uid) }, known)?.pass === false) return "filtered";
      const text = await readBody(client!, uid, message.bodyStructure);
      if (text == null) return "filtered";
      const mail: IncomingMail = {
        gmailId: gmailIdOf(message.emailId),
        uid,
        messageId: message.envelope?.messageId?.replace(/[<>]/g, "").slice(0, 300) ?? null,
        sender,
        subject,
        receivedAt,
        text,
      };
      return processMail(context, mail, deps.extract ?? requestExtraction);
    };

    for (const uid of uids) {
      counts.read += 1;
      const outcome = await read(uid);
      if (outcome) count(outcome);
      lastUid = uid;
    }

    // Emails that waited for the AI (or failed to write) are tried again while recent.
    if (!context.aiDown && uidValidity && state?.uidValidity === uidValidity) {
      const waiting = await db.emailMessage.findMany({
        where: {
          userId,
          status: { in: ["waiting_ai", "failed"] },
          // Not the ones this run just read.
          uid: { not: null, notIn: uids },
          receivedAt: { gte: new Date(now.getTime() - RETRY_DAYS * DAY_MS) },
        },
        orderBy: { receivedAt: "asc" },
        take: 20,
        select: { uid: true },
      });
      for (const row of waiting) {
        if (context.aiDown) break;
        counts.retried += 1;
        const outcome = await read(row.uid!);
        if (outcome) count(outcome);
      }
    }

    await refreshTrust(userId);
    await db.emailIngestState.update({
      where: { userId },
      data: {
        mailbox,
        uidValidity,
        lastUid: lastUid || null,
        lastCheckAt: now,
        lastSuccessAt: now,
        lastError: context.aiDown ? `Waiting for the AI: ${context.aiDown}` : null,
        lastErrorAt: context.aiDown ? now : null,
        lastRun: { ...counts, at: now.toISOString() } as Prisma.InputJsonValue,
        ...(mailboxCheck ? { mailboxCheck: mailboxCheck as unknown as Prisma.InputJsonValue } : {}),
      },
    });
    return { status: "ok", counts, lastUid: lastUid || null };
  } catch (error) {
    const message = runError(error);
    await db.emailIngestState
      .update({ where: { userId }, data: { lastCheckAt: now, lastError: message, lastErrorAt: now } })
      .catch(() => undefined);
    return { status: "error", error: message };
  } finally {
    if (client) await client.logout().catch(() => client!.close());
    await db.emailIngestState.update({ where: { userId }, data: { leaseUntil: null } }).catch(() => undefined);
  }
}

// ── The job ──────────────────────────────────────────────────────────────

let db: PrismaClient | null = null;
const running = new Map<string, Promise<PollResult>>();

/** Runs one user's poll unless one is already running in this process. */
export function runEmailIngest(userId: string): Promise<PollResult> {
  const current = running.get(userId);
  if (current) return current;
  const run = pollUser(userId, { db: db ?? prisma })
    .catch((error) => {
      console.error("Email reader failed:", (error as Error).message);
      return { status: "error", error: "The email reader failed" } as PollResult;
    })
    .finally(() => running.delete(userId));
  running.set(userId, run);
  return run;
}

export async function sweepEmail() {
  if (!db) return;
  const users = await db.mailConnection.findMany({ select: { userId: true } });
  for (const { userId } of users) await runEmailIngest(userId);
}

/** Started by the data service: every 5 minutes. EMAIL_INGEST=off turns it off. */
export function startEmailIngestJob(client: PrismaClient, intervalMs = Number(process.env.EMAIL_INGEST_INTERVAL_MS) || 5 * 60 * 1000) {
  if (process.env.EMAIL_INGEST === "off") return;
  db = client;
  let sweeping = false;
  const tick = () => {
    if (sweeping) return;
    sweeping = true;
    void sweepEmail()
      .catch(() => undefined)
      .finally(() => (sweeping = false));
  };
  setInterval(tick, intervalMs).unref();
  setTimeout(tick, 45000).unref();
}
