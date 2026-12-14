import { Prisma } from "@prisma/client";
import prisma from "../../lib/prisma";
import { publicEntry } from "../transactions/assistant-entries.service";
import { ensureSeeded, refreshTrust } from "./ingest.service";
import { ignoreSender, unignoreSender } from "./discovery";

/**
 * What Settings › Email shows, and what twee and Hermes read: the
 * connection, the last check, the templates with their record, the senders
 * read or ignored, the recent AI extractions and their cost, and the newest
 * entries the reader wrote. Never an email body.
 */

const DAY_MS = 86400000;
const money = (value: unknown) => (value == null ? null : Number(value));

export class EmailIngestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function emailStatus(userId: string, now = new Date()) {
  await ensureSeeded(userId);
  const since = new Date(now.getTime() - 30 * DAY_MS);
  const [connection, state, templates, sources, recentAi, cost, waiting, counts] = await Promise.all([
    prisma.mailConnection.findUnique({ where: { userId }, select: { address: true, checkedAt: true } }),
    prisma.emailIngestState.findUnique({ where: { userId } }),
    prisma.emailTemplate.findMany({ where: { userId }, orderBy: [{ bank: "asc" }, { kind: "asc" }, { createdAt: "desc" }] }),
    prisma.transactionSource.findMany({
      where: { userId, kind: "email" },
      select: { id: true, senders: true, enabled: true, channel: true, account: { select: { id: true, name: true } }, card: { select: { last4: true } } },
    }),
    prisma.emailMessage.findMany({
      where: { userId, extractedBy: "ai" },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.emailMessage.aggregate({
      where: { userId, aiProvider: { not: null }, updatedAt: { gte: since } },
      _count: { _all: true },
      _sum: { aiCostUsd: true, aiInputTokens: true, aiOutputTokens: true },
    }),
    prisma.emailMessage.count({ where: { userId, status: "waiting_ai" } }),
    refreshTrust(userId),
  ]);
  const record = (id: string) => counts.get(id) ?? { clean: 0, corrected: 0 };
  return {
    connection: { connected: Boolean(connection), address: connection?.address ?? null, checkedAt: connection?.checkedAt ?? null },
    paused: state?.paused ?? false,
    running: Boolean(state?.leaseUntil && state.leaseUntil > now),
    lastCheckAt: state?.lastCheckAt ?? null,
    lastSuccessAt: state?.lastSuccessAt ?? null,
    lastError: state?.lastError ?? null,
    lastErrorAt: state?.lastErrorAt ?? null,
    lastRun: state?.lastRun ?? null,
    mailboxCheck: state?.mailboxCheck ?? null,
    waitingForAi: waiting,
    templates: templates.map((template) => ({
      id: template.id,
      bank: template.bank,
      kind: template.kind,
      senders: template.senders,
      status: template.status,
      origin: template.origin,
      samples: template.samples,
      disagreements: template.disagreements,
      matches: template.matches,
      trusted: template.trusted,
      ...record(template.id),
      lastMatchedAt: template.lastMatchedAt,
      promotedAt: template.promotedAt,
      brokenAt: template.brokenAt,
      retiredAt: template.retiredAt,
      replacesId: template.replacesId,
      note: template.note,
      createdAt: template.createdAt,
    })),
    senders: {
      approved: sources.flatMap((source) =>
        source.senders.map((sender) => ({
          sender,
          enabled: source.enabled,
          channel: source.channel,
          sourceId: source.id,
          account: source.account.name,
          accountId: source.account.id,
          card: source.card?.last4 ?? null,
        })),
      ),
      ignored: state?.ignoredSenders ?? [],
    },
    recentAi: recentAi.map((message) => ({
      id: message.id,
      receivedAt: message.receivedAt,
      sender: message.sender,
      subject: message.subject,
      status: message.status,
      reason: message.reason,
      facts: message.facts,
      transactionId: message.transactionId,
      provider: message.aiProvider,
      model: message.aiModel,
      inputTokens: message.aiInputTokens,
      outputTokens: message.aiOutputTokens,
      costUsd: money(message.aiCostUsd),
      ms: message.aiMs,
    })),
    aiLast30Days: {
      calls: cost._count._all,
      inputTokens: cost._sum.aiInputTokens ?? 0,
      outputTokens: cost._sum.aiOutputTokens ?? 0,
      costUsd: money(cost._sum.aiCostUsd) ?? 0,
    },
  };
}

/** The newest entries the reader wrote, newest email first; since (ISO time) limits them to later emails. */
export async function newestEntries(userId: string, options: { since?: Date | null; limit: number }) {
  const messages = await prisma.emailMessage.findMany({
    where: {
      userId,
      status: "written",
      transactionId: { not: null },
      ...(options.since ? { receivedAt: { gt: options.since } } : {}),
    },
    orderBy: { receivedAt: "desc" },
    take: options.limit,
  });
  const transactions = await prisma.transaction.findMany({
    where: { userId, id: { in: messages.map((message) => message.transactionId!) } },
    include: { category: true },
  });
  const byId = new Map(transactions.map((transaction) => [transaction.id, transaction]));
  return messages
    .filter((message) => byId.has(message.transactionId!))
    .map((message) => ({
      receivedAt: message.receivedAt,
      sender: message.sender,
      extractedBy: message.extractedBy,
      externalId: message.externalId,
      transaction: publicEntry(byId.get(message.transactionId!)!),
    }));
}

/**
 * Charges the reader skipped on purpose but whose facts matter, like UOB's
 * next-morning BUS/MRT total (SimplyGo's journeys are the entries; twee's
 * SimplyGo check compares against it).
 */
export async function skippedCharges(userId: string, options: { since?: Date | null; limit: number }) {
  const messages = await prisma.emailMessage.findMany({
    where: {
      userId,
      status: "skipped",
      facts: { not: Prisma.DbNull },
      ...(options.since ? { receivedAt: { gt: options.since } } : {}),
    },
    orderBy: { receivedAt: "desc" },
    take: options.limit,
  });
  return messages.map((message) => ({
    receivedAt: message.receivedAt,
    sender: message.sender,
    reason: message.reason,
    externalId: message.externalId,
    facts: message.facts,
  }));
}

export async function setPaused(userId: string, paused: boolean) {
  await prisma.emailIngestState.upsert({ where: { userId }, create: { userId, paused }, update: { paused } });
  return { paused };
}

/**
 * Puts an earlier version of a template back: it becomes active (and keeps
 * its trust record), and the templates that took over from it (or are active
 * for the same sender and kind) retire.
 */
export async function rollbackTemplate(userId: string, templateId: string) {
  const template = await prisma.emailTemplate.findFirst({ where: { id: templateId, userId } });
  if (!template) throw new EmailIngestError(404, "Template not found");
  if (template.status === "active") throw new EmailIngestError(409, "This template is already active");
  const now = new Date();
  const replacing = await prisma.emailTemplate.findMany({
    where: {
      userId,
      id: { not: template.id },
      status: { in: ["active", "candidate", "broken"] },
      OR: [{ replacesId: template.id }, { kind: template.kind, senders: { hasSome: template.senders } }],
    },
    select: { id: true },
  });
  await prisma.$transaction([
    prisma.emailTemplate.update({
      where: { id: template.id },
      data: { status: "active", retiredAt: null, brokenAt: null, disagreements: 0, note: "Rolled back to this version" },
    }),
    prisma.emailTemplate.updateMany({
      where: { id: { in: replacing.map((row) => row.id) } },
      data: { status: "retired", retiredAt: now, note: "Retired by a rollback" },
    }),
  ]);
  return { activated: template.id, retired: replacing.map((row) => row.id) };
}

/** Stops using a template: its layout goes to the AI again (and is relearned). */
export async function retireTemplate(userId: string, templateId: string) {
  const template = await prisma.emailTemplate.findFirst({ where: { id: templateId, userId } });
  if (!template) throw new EmailIngestError(404, "Template not found");
  await prisma.emailTemplate.update({
    where: { id: template.id },
    data: { status: "retired", retiredAt: new Date(), note: "Retired by hand" },
  });
  return { retired: template.id };
}

export async function setSenderIgnored(userId: string, sender: string, ignored: boolean) {
  const address = ignored ? await ignoreSender(userId, sender) : await unignoreSender(userId, sender);
  return { sender: address, ignored };
}
