import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import prisma from "../../lib/prisma";
import { ALL_ROWS, ANY_REVIEW, MOVEMENT_ROWS } from "../../lib/ledger-scope";
import { userToday } from "../../lib/user-timezone";
import { EntryError, audit, findAccount, type EntryActor } from "../transactions/assistant-entries.service";
import { localCurrency } from "../transactions/foreign-amounts";
import { TransactionService } from "../transactions/transactions.service";
import { EPSILON, money, toNumber } from "./links.core";
import { replaceLinks, runInTransaction } from "./links.service";
import { reimbursementLists } from "./reimbursables.core";
import { linkedRows, savedLinks, shareLinesOf } from "./reimbursables.service";
import {
  type Choice,
  type LoggedIncoming,
  type OpenShare,
  type PaymentInput,
  type RowPlan,
  allCertain,
  planPayments,
  repaymentLabel,
  resolvePaymentDate,
} from "./repayments.core";

/**
 * Repayments into the user's wallet that no email reports (PayLah transfers
 * in): recorded from a screenshot the assistant reads, or with one tap on a
 * person's share ("Paid back"). Each becomes a reviewed money-in entry on the
 * account (PayLah unless another is chosen), category Reimbursement, linked
 * to the expense whose share it pays back; its label names the person, so it
 * counts against their share. The entries are unconfirmed like email entries
 * (reconciled false), so a later statement import matches them by amount,
 * date and account instead of adding them again.
 *
 * A batch is one audit event (target repayment_batch) listing its entries;
 * Undo deletes them, and their links with them.
 */

const day = (date: Date) => date.toISOString().slice(0, 10);
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const money2 = z.number().positive().max(9_999_999.99);

export const PaymentSchema = z
  .object({
    date: z.string().trim().max(20).nullable().describe("YYYY-MM-DD; MM-DD or '20 Dec' when the screenshot shows no year (the latest such day not after today)"),
    time: z.string().trim().max(8).nullish(),
    sender: z.string().trim().max(120).nullable(),
    amount: money2.nullable(),
    reference: z.string().trim().max(80).nullish(),
    unreadable: z.string().trim().max(200).nullish(),
  })
  .strict();

const ShareLinkSchema = z.object({ transactionId: z.string().min(1).max(128), shareId: z.string().min(1).max(128), amount: money2 }).strict();
export const ChoiceSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("link"), links: z.array(ShareLinkSchema).min(1).max(30) }).strict(),
  z.object({ action: z.literal("record") }).strict(),
  z.object({ action: z.literal("skip") }).strict(),
]);

export const RecordSchema = z
  .object({
    payments: z.array(PaymentSchema).min(1).max(30),
    /** The account the money came into: a name, identifier or id; PayLah by default. */
    account: z.string().trim().min(1).max(120).optional(),
    /** auto (default): record at once when every row is certain; preview: only plan. */
    mode: z.enum(["auto", "preview"]).optional(),
    /** The user's decision per row (by index), replacing Fortuna's suggestion; recorded as given. */
    choices: z.array(ChoiceSchema.nullable()).max(30).optional(),
  })
  .strict();
export type RecordInput = z.infer<typeof RecordSchema>;

export const PaidBackSchema = z
  .object({
    transactionId: z.string().min(1).max(128),
    shareId: z.string().min(1).max(128),
    amount: money2,
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date is YYYY-MM-DD").optional(),
    account: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export type AccountRef = { accountId: string; accountIdentifier: string | null; name: string };

/** The account repayments go to: the one named, else the user's PayLah account. */
export async function repaymentAccount(userId: string, ref?: string | null): Promise<AccountRef> {
  if (ref) {
    const found = await findAccount(userId, ref);
    if (!found?.accountId) throw new EntryError(400, `No account called ${ref}`);
    return { accountId: found.accountId, accountIdentifier: found.accountIdentifier, name: found.label || found.accountIdentifier || ref };
  }
  const paylah = await prisma.financialAccount.findFirst({
    where: { userId, archived: false, name: { contains: "paylah", mode: "insensitive" } },
    include: { identifiers: { orderBy: { createdAt: "asc" }, take: 1 } },
    orderBy: { createdAt: "asc" },
  });
  if (!paylah) throw new EntryError(400, "No PayLah account found: say which account the money came into");
  return { accountId: paylah.id, accountIdentifier: paylah.identifiers[0]?.accountIdentifier ?? null, name: paylah.name };
}

/**
 * Every open share: reimbursables not resolved, To review ones too (they can
 * be paid back, fortu-ecdf), with what each person has left after the saved
 * links (shareProgress), on expenses with something outstanding.
 */
export async function openShares(userId: string): Promise<OpenShare[]> {
  const rows = await prisma.transaction.findMany({
    where: { userId, ...ANY_REVIEW, reimbursable: true, reimbursementResolvedAt: null },
    include: { reimbursableShares: { orderBy: [{ position: "asc" }, { id: "asc" }] } },
    orderBy: [{ date: "asc" }, { id: "asc" }],
  });
  if (!rows.length) return [];
  const links = await savedLinks(userId, rows.map((row) => row.id));
  const lines = shareLinesOf(rows, links, await linkedRows(userId, links));
  const outstanding = new Map(
    reimbursementLists({
      reimbursables: rows.map((row) => ({ id: row.id, owed: toNumber(row.reimbursableAmount), resolved: false })),
      reimbursements: [],
      links,
    }).owed.map((line) => [line.id, line.outstanding]),
  );
  return rows.flatMap((row) => {
    const open = outstanding.get(row.id) ?? 0;
    if (open <= EPSILON) return [];
    return (lines.get(row.id) ?? [])
      .filter((share) => share.left > EPSILON)
      .map((share) => ({
        transactionId: row.id,
        shareId: share.id,
        name: share.name,
        date: day(row.date),
        description: row.description,
        label: row.label,
        note: row.reimbursableNote,
        owedBy: row.reimbursableOwedBy,
        owed: share.owed,
        left: money(Math.min(share.left, open)),
        ...(row.reviewStatus === "to_review" ? { toReview: true } : {}),
      }));
  });
}

/** Money in already on the account within a day of the payments (internal transfers left out). */
async function loggedIncoming(userId: string, accountId: string, dates: string[]): Promise<LoggedIncoming[]> {
  if (!dates.length) return [];
  const sorted = [...dates].sort();
  const from = new Date(`${sorted[0]}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 1);
  const to = new Date(`${sorted[sorted.length - 1]}T00:00:00Z`);
  to.setUTCDate(to.getUTCDate() + 2);
  const rows = await prisma.transaction.findMany({
    where: { userId, ...MOVEMENT_ROWS, accountId, amountIn: { gt: 0 }, date: { gte: from, lt: to } },
    select: { id: true, date: true, description: true, label: true, amountIn: true, linkage: true, metadata: true },
  });
  return rows
    .filter((row) => record(row.linkage).type !== "internal")
    .map((row) => ({
      id: row.id,
      date: day(row.date),
      description: row.description,
      label: row.label,
      amountIn: money(toNumber(row.amountIn)),
      batchId: (record(record(row.metadata).repayment).batchId as string | undefined) ?? null,
    }));
}

export type RepaymentPlan = { account: AccountRef; today: string; rows: RowPlan[]; certain: boolean };

/** How each payment would be recorded; nothing is saved. */
export async function planRepayments(userId: string, input: Pick<RecordInput, "payments" | "account">): Promise<RepaymentPlan> {
  const account = await repaymentAccount(userId, input.account);
  const today = await userToday(userId);
  const payments: PaymentInput[] = input.payments.map((payment) => {
    const date = resolvePaymentDate(payment.date, today);
    return {
      date,
      time: payment.time ?? null,
      sender: payment.sender?.trim() || null,
      amount: payment.amount,
      reference: payment.reference ?? null,
      unreadable: payment.unreadable || (payment.date && !date ? `Couldn't read the date "${payment.date}"` : null),
    };
  });
  const [shares, logged] = await Promise.all([
    openShares(userId),
    loggedIncoming(userId, account.accountId, payments.flatMap((payment) => (payment.date ? [payment.date] : []))),
  ]);
  const rows = planPayments(payments, shares, logged);
  return { account, today, rows, certain: allCertain(rows) };
}

export type RecordedEntry = {
  transactionId: string;
  date: string;
  amount: number;
  sender: string | null;
  label: string;
  links: Array<{ transactionId: string; shareId: string; name: string | null; amount: number; date: string; description: string; label: string | null }>;
};
export type RepaymentBatch = { batchId: string; account: AccountRef; entries: RecordedEntry[]; skipped: number };

/**
 * Records the rows with their choices in one database transaction: an entry
 * per row not skipped, linked to the shares it pays back. Links must point at
 * open shares, together at most the payment (the rest stays unused
 * reimbursement money).
 */
export async function applyRepayments(
  userId: string,
  input: {
    account: AccountRef;
    rows: Array<{ payment: PaymentInput; choice: Choice }>;
    source: "screenshot" | "paid_back";
    conversationId?: string | null;
  },
  actor: EntryActor,
): Promise<RepaymentBatch> {
  const batchId = randomUUID();
  return runInTransaction(async (db) => {
    const shares = new Map((await openShares(userId)).map((share) => [share.shareId, share]));
    const reserved = await TransactionService.ensureReservedCategories(userId);
    const currency = await localCurrency(userId);
    const entries: RecordedEntry[] = [];
    let skipped = 0;
    for (const [index, { payment, choice }] of input.rows.entries()) {
      if (choice.action === "skip") {
        skipped += 1;
        continue;
      }
      const row = `Row ${index + 1}`;
      if (!payment.date || payment.amount === null || !(payment.amount > 0)) throw new EntryError(400, `${row}: give its date and amount, or skip it`);
      const links = choice.action === "link" ? choice.links : [];
      for (const link of links) {
        const share = shares.get(link.shareId);
        if (!share || share.transactionId !== link.transactionId) throw new EntryError(409, `${row}: that share is no longer open`);
        if (cents(link.amount) > cents(share.left)) throw new EntryError(400, `${row}: ${share.name ?? "the share"} has only ${share.left.toFixed(2)} left`);
        share.left = money(share.left - link.amount);
      }
      if (cents(links.reduce((sum, link) => sum + link.amount, 0)) > cents(payment.amount))
        throw new EntryError(400, `${row}: the links add up to more than ${payment.amount.toFixed(2)}`);
      const targets = links.map((link) => shares.get(link.shareId)!);
      const label = repaymentLabel({ names: targets.map((share) => share.name), sender: payment.sender, expense: targets[0] ?? null });
      const who = payment.sender || targets.find((share) => share.name)?.name || null;
      const description =
        input.source === "paid_back"
          ? `Paid back${who ? ` by ${who}` : ""}`
          : `${input.account.name}: received from ${payment.sender || "unknown sender"}`;
      const created = await prisma.transaction.create({
        data: {
          userId,
          entrySource: input.source === "paid_back" ? "manual" : "assistant",
          reviewStatus: "reviewed",
          reviewedAt: new Date(),
          reviewReasons: [],
          date: new Date(`${payment.date}T00:00:00.000Z`),
          description: description.slice(0, 500),
          label,
          categoryId: reserved.reimbursement.id,
          amountIn: payment.amount,
          currency,
          accountIdentifier: input.account.accountIdentifier,
          accountId: input.account.accountId,
          linkage: { type: "reimbursement", autoDetected: false },
          metadata: {
            ...(payment.time && /^\d{2}:\d{2}/.test(payment.time) ? { time: payment.time.slice(0, 5) } : {}),
            repayment: {
              batchId,
              source: input.source,
              ...(payment.sender ? { sender: payment.sender } : {}),
              ...(payment.reference ? { reference: payment.reference } : {}),
            },
          },
        },
      });
      if (links.length) {
        const byExpense = new Map<string, number>();
        for (const link of links) byExpense.set(link.transactionId, money((byExpense.get(link.transactionId) ?? 0) + link.amount));
        await replaceLinks(db, userId, {
          subject: { transactionId: created.id },
          role: "reimbursement",
          links: [...byExpense.entries()].map(([transactionId, amount]) => ({ other: { transactionId }, amount })),
        });
      }
      const entry: RecordedEntry = {
        transactionId: created.id,
        date: payment.date,
        amount: money(payment.amount),
        sender: payment.sender,
        label,
        links: links.map((link) => {
          const share = shares.get(link.shareId)!;
          return { transactionId: link.transactionId, shareId: link.shareId, name: share.name, amount: money(link.amount), date: share.date, description: share.description, label: share.label };
        }),
      };
      await audit(userId, actor, "record_repayment", created.id, { afterValue: { ...entry, batchId, account: input.account.name } });
      entries.push(entry);
    }
    if (!entries.length) throw new EntryError(400, "Nothing to record: every row is skipped");
    await prisma.agentAuditEvent.create({
      data: {
        userId,
        ...actor,
        toolName: "record_repayments",
        targetType: "repayment_batch",
        targetId: batchId,
        afterValue: json({
          source: input.source,
          account: input.account,
          transactionIds: entries.map((entry) => entry.transactionId),
          entries,
          ...(input.conversationId ? { conversationId: input.conversationId } : {}),
        }),
      },
    });
    return { batchId, account: input.account, entries, skipped };
  });
}

const cents = (value: number) => Math.round(value * 100);
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

export type RecordResult =
  | ({ status: "applied"; batch: RepaymentBatch } & RepaymentPlan)
  | ({ status: "needs_confirmation" | "preview" } & RepaymentPlan);

/**
 * Plans the payments and, when every row is certain (or the user gave each
 * row's choice), records them at once. Otherwise nothing is saved and the
 * plan comes back for one confirmation of the whole batch.
 */
export async function recordRepayments(
  userId: string,
  input: RecordInput,
  actor: EntryActor,
  options: { conversationId?: string | null } = {},
): Promise<RecordResult> {
  const plan = await planRepayments(userId, input);
  const rows = plan.rows.map((row, index) => {
    const chosen = input.choices?.[index];
    return chosen ? { ...row, choice: chosen } : row;
  });
  const decided = !!input.choices?.length;
  if (input.mode === "preview") return { status: "preview", ...plan, rows };
  if (!decided && !plan.certain) return { status: "needs_confirmation", ...plan, rows };
  const batch = await applyRepayments(
    userId,
    { account: plan.account, rows: rows.map((row) => ({ payment: row.payment, choice: row.choice })), source: "screenshot", conversationId: options.conversationId },
    actor,
  );
  return { status: "applied", batch, ...plan, rows };
}

/** "Paid back": the person paid back `amount` of their share; one entry linked to it. */
export async function paidBack(userId: string, input: z.infer<typeof PaidBackSchema>, actor: EntryActor) {
  const share = await prisma.reimbursableShare.findFirst({ where: { id: input.shareId, userId, transactionId: input.transactionId } });
  if (!share) throw new EntryError(404, "Share not found");
  const open = (await openShares(userId)).find((item) => item.shareId === input.shareId);
  if (!open) throw new EntryError(409, `${share.name ?? "This share"} has nothing left to pay back`);
  if (cents(input.amount) > cents(open.left)) throw new EntryError(400, `${share.name ?? "The share"} has only ${open.left.toFixed(2)} left`);
  const account = await repaymentAccount(userId, input.account);
  const date = input.date ?? (await userToday(userId));
  return applyRepayments(
    userId,
    {
      account,
      rows: [
        {
          payment: { date, sender: share.name, amount: input.amount },
          choice: { action: "link", links: [{ transactionId: input.transactionId, shareId: input.shareId, amount: input.amount }] },
        },
      ],
      source: "paid_back",
    },
    actor,
  );
}

/**
 * What the Paid back sheet needs for one expense: each person's share with
 * what they owe, have repaid and have left, and the account it defaults to
 * (PayLah; null when there is none, so the user picks one).
 */
export async function paidBackOptions(userId: string, transactionId: string) {
  const row = await prisma.transaction.findFirst({
    where: { ...ALL_ROWS, userId, id: transactionId },
    include: { reimbursableShares: { orderBy: [{ position: "asc" }, { id: "asc" }] } },
  });
  if (!row) throw new EntryError(404, "Transaction not found");
  const links = row.reimbursable ? await savedLinks(userId, [row.id]) : [];
  const shares = row.reimbursable ? (shareLinesOf([row], links, await linkedRows(userId, links)).get(row.id) ?? []) : [];
  const account = await repaymentAccount(userId).catch(() => null);
  return { transactionId: row.id, resolved: !!row.reimbursementResolvedAt, today: await userToday(userId), account, shares };
}

/**
 * Undo: deletes the batch's entries, and their links with them, so the shares
 * are owed again. Entries a statement has confirmed since stay; say so.
 */
export async function undoRepayments(userId: string, batchId: string, actor: EntryActor) {
  const batch = await prisma.agentAuditEvent.findFirst({
    where: { userId, toolName: "record_repayments", targetType: "repayment_batch", targetId: batchId },
  });
  if (!batch) throw new EntryError(404, "Repayment batch not found");
  const after = record(batch.afterValue);
  const ids = Array.isArray(after.transactionIds) ? after.transactionIds.filter((id): id is string => typeof id === "string") : [];
  const conversationId = typeof after.conversationId === "string" ? after.conversationId : null;
  const done = await prisma.agentAuditEvent.findFirst({
    where: { userId, toolName: "undo_repayments", targetType: "repayment_batch", targetId: batchId },
  });
  if (done) return { batchId, removed: 0, alreadyUndone: true, conversationId };
  return runInTransaction(async () => {
    const rows = await prisma.transaction.findMany({ where: { ...ALL_ROWS, userId, id: { in: ids } }, select: { id: true, reconciled: true, splitAt: true } });
    const confirmed = rows.filter((row) => row.reconciled || row.splitAt);
    if (confirmed.length)
      throw new EntryError(
        409,
        `${confirmed.length === 1 ? "One of these entries was" : `${confirmed.length} of these entries were`} confirmed by a statement or split since; remove ${confirmed.length === 1 ? "it" : "them"} from the transaction instead`,
      );
    if (rows.length) await TransactionService.deleteTransactions(rows.map((row) => row.id), userId);
    await prisma.agentAuditEvent.create({
      data: {
        userId,
        ...actor,
        toolName: "undo_repayments",
        targetType: "repayment_batch",
        targetId: batchId,
        beforeValue: json({ transactionIds: rows.map((row) => row.id) }),
        afterValue: json({ removed: rows.length }),
      },
    });
    return { batchId, removed: rows.length, alreadyUndone: false, conversationId };
  });
}
