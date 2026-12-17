import type { Prisma, PrismaClient } from "@prisma/client";
import { deleteImageIfUnused, imageBytesFromInput, saveImage, sniffImageType } from "../images/image-store";
import { GUESS_BATCH, requestGuesses, type Guess, type GuessInput } from "./domain-guess";
import { LogoRejected, normaliseLogo } from "./logo-image";
import { findLogo, logoDevKey, warnIfPublishableKey, type LogoResult } from "./logo-sources";
import { cleanDomain, matchMerchant } from "./merchant";
import { ANY_REVIEW } from "../../lib/ledger-scope";

/**
 * Merchant logos: each transaction is filed under its normalised merchant,
 * each merchant is resolved once per user (rule or model -> domain -> logo),
 * and the logo is attached to the merchant's transactions that have no image
 * of their own. Safe to run again: it only picks up what isn't done yet.
 *
 * transactions.image_source: auto = the merchant's logo; manual = set or
 * cleared by hand (never touched here); null = no image yet.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export type LogoJobOptions = {
  now?: Date;
  guess?: (userId: string, merchants: GuessInput[]) => Promise<Guess[] | null>;
  find?: (domain: string) => Promise<LogoResult>;
  /** Transactions filed per run. */
  maxTransactions?: number;
  /** Logo lookups (logo.dev or the site) per run. */
  maxLookups?: number;
  /** Pause between lookups, to be gentle with logo.dev and the sites. */
  delayMs?: number;
  /** Whether a logo.dev key is set (default: from the environment). */
  hasLogoDevKey?: boolean;
};

export type LogoJobStats = { filed: number; guessed: number; looked: number; found: number; attached: number };

const MAX_ATTEMPTS = 5;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const later = (now: Date, attempts: number) => new Date(now.getTime() + Math.min(2 ** attempts, 48) * 60 * 60 * 1000);

/** Files the transactions not looked at yet under their merchant (or none). */
export async function fileTransactions(db: Db, userId: string, options: LogoJobOptions = {}) {
  const now = options.now ?? new Date();
  const rows = await db.transaction.findMany({
    // Logos for every entry, waiting for review too.
    where: { userId, ...ANY_REVIEW, logoCheckedAt: null, imageId: null, imageSource: null },
    select: { id: true, description: true, label: true, category: { select: { name: true } } },
    orderBy: { date: "desc" },
    take: options.maxTransactions ?? 2000,
  });
  const byKey = new Map<string, { ids: string[]; domain: string | null; sampleText: string; sampleLabel: string | null }>();
  const skipped: string[] = [];
  for (const row of rows) {
    const match = matchMerchant({ description: row.description, label: row.label, categoryName: row.category?.name });
    if (match.skip) {
      skipped.push(row.id);
      continue;
    }
    const entry = byKey.get(match.key) ?? { ids: [], domain: null, sampleText: match.sampleText, sampleLabel: match.sampleLabel };
    entry.ids.push(row.id);
    entry.domain ??= match.domain;
    byKey.set(match.key, entry);
  }
  for (const [merchantKey, entry] of byKey) {
    const existing = await db.merchantLogo.findUnique({ where: { userId_merchantKey: { userId, merchantKey } } });
    if (!existing)
      await db.merchantLogo
        .create({
          data: {
            userId,
            merchantKey,
            sampleText: entry.sampleText,
            sampleLabel: entry.sampleLabel,
            domain: entry.domain,
            domainSource: entry.domain ? "rule" : null,
          },
        })
        .catch(() => undefined); // created at the same time by another run
    else if (!existing.domain && entry.domain && existing.status === "pending")
      await db.merchantLogo.update({ where: { id: existing.id }, data: { domain: entry.domain, domainSource: "rule" } });
    await db.transaction.updateMany({
      where: { id: { in: entry.ids }, userId },
      data: { logoMerchantKey: merchantKey, logoCheckedAt: now },
    });
  }
  if (skipped.length)
    await db.transaction.updateMany({
      where: { id: { in: skipped }, userId },
      data: { logoMerchantKey: null, logoCheckedAt: now },
    });
  return rows.length;
}

/** Asks the model for the domains no rule knew. Returns how many were answered. */
async function guessDomains(db: Db, userId: string, options: LogoJobOptions, now: Date) {
  const waiting = await db.merchantLogo.findMany({
    where: { userId, status: "pending", domain: null, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
    orderBy: { createdAt: "asc" },
    take: GUESS_BATCH * 4,
  });
  const guess = options.guess ?? requestGuesses;
  let answered = 0;
  for (let start = 0; start < waiting.length; start += GUESS_BATCH) {
    const batch = waiting.slice(start, start + GUESS_BATCH);
    const guesses = await guess(
      userId,
      batch.map((merchant) => ({ key: merchant.merchantKey, text: merchant.sampleText || merchant.merchantKey, label: merchant.sampleLabel })),
    );
    const byKey = new Map((guesses ?? []).map((entry) => [entry.key, entry]));
    for (const merchant of batch) {
      const answer = byKey.get(merchant.merchantKey);
      if (!answer) {
        // No chat connection, or no answer for this one: ask again later.
        const attempts = merchant.attempts + 1;
        await db.merchantLogo.update({
          where: { id: merchant.id },
          data:
            attempts >= MAX_ATTEMPTS
              ? { status: "no_logo", note: "no_domain_answer", attempts, checkedAt: now }
              : { attempts, nextAttemptAt: later(now, attempts), note: guesses ? "no_domain_answer" : "no_chat_model" },
        });
        continue;
      }
      answered++;
      await db.merchantLogo.update({
        where: { id: merchant.id },
        data: answer.domain
          ? { domain: answer.domain, domainSource: "model", confidence: answer.confidence, attempts: 0, nextAttemptAt: null }
          : { status: "no_logo", note: "no_domain", confidence: answer.confidence, checkedAt: now },
      });
    }
    if (!guesses) break;
  }
  return answered;
}

/** Finds and stores the logos of merchants with a domain. */
async function lookUpLogos(db: Db, userId: string, options: LogoJobOptions, now: Date) {
  const hasKey = options.hasLogoDevKey ?? Boolean(logoDevKey());
  const ready = await db.merchantLogo.findMany({
    where: {
      userId,
      OR: [
        { status: "pending", domain: { not: null }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
        // Found nothing before logo.dev had a key: ask logo.dev once.
        ...(hasKey ? [{ status: "no_logo", domain: { not: null }, logoDevCheckedAt: null, logoSource: null }] : []),
      ],
    },
    orderBy: { createdAt: "asc" },
    take: options.maxLookups ?? 40,
  });
  const find = options.find ?? ((domain: string) => findLogo(domain));
  let looked = 0;
  let found = 0;
  for (const merchant of ready) {
    // One lookup per domain: another merchant with the same website already has the answer.
    const sibling = await db.merchantLogo.findFirst({
      where: {
        userId,
        domain: merchant.domain,
        id: { not: merchant.id },
        OR: [{ status: "ready" }, { status: "no_logo", ...(hasKey ? { logoDevCheckedAt: { not: null } } : {}) }],
      },
      orderBy: { updatedAt: "desc" },
    });
    if (sibling) {
      await db.merchantLogo.update({
        where: { id: merchant.id },
        data: sibling.imageId
          ? { status: "ready", imageId: sibling.imageId, logoSource: sibling.logoSource, note: null, checkedAt: now }
          : { status: "no_logo", note: sibling.note, checkedAt: now, logoDevCheckedAt: sibling.logoDevCheckedAt },
      });
      if (sibling.imageId) found++;
      continue;
    }
    if (looked > 0 && options.delayMs !== 0) await sleep(options.delayMs ?? 1000);
    looked++;
    const result = await find(merchant.domain!).catch(
      (): LogoResult => ({ found: false, reason: "lookup_failed", retryable: true }),
    );
    if (result.found) {
      const image = await saveImage(db, userId, result.png, { sourceUrl: result.sourceUrl });
      await db.merchantLogo.update({
        where: { id: merchant.id },
        data: {
          status: "ready",
          imageId: image.id,
          logoSource: result.source,
          note: null,
          checkedAt: now,
          nextAttemptAt: null,
          ...(result.askedLogoDev ? { logoDevCheckedAt: now } : {}),
        },
      });
      found++;
      continue;
    }
    const attempts = merchant.status === "pending" ? merchant.attempts + 1 : 1;
    const askedLogoDev = result.askedLogoDev ? { logoDevCheckedAt: now } : {};
    await db.merchantLogo.update({
      where: { id: merchant.id },
      data:
        result.retryable && attempts < MAX_ATTEMPTS
          ? { status: "pending", attempts, nextAttemptAt: later(now, attempts), note: result.reason, ...askedLogoDev }
          : { status: "no_logo", attempts, note: result.reason, checkedAt: now, ...askedLogoDev },
    });
    if (result.stopRun) break;
  }
  return { looked, found };
}

/**
 * Puts each ready merchant's logo on its transactions that have no image of
 * their own, and replaces an outdated automatic one. Hand-set images stay.
 */
export async function applyLogos(db: Db, userId: string, merchantKeys?: string[]) {
  const merchants = await db.merchantLogo.findMany({
    where: { userId, status: "ready", imageId: { not: null }, ...(merchantKeys ? { merchantKey: { in: merchantKeys } } : {}) },
    select: { merchantKey: true, imageId: true },
  });
  let attached = 0;
  for (const merchant of merchants) {
    const replaced = await db.transaction.findMany({
      where: { userId, ...ANY_REVIEW, logoMerchantKey: merchant.merchantKey, imageSource: "auto", imageId: { not: merchant.imageId } },
      select: { imageId: true },
      distinct: ["imageId"],
    });
    const result = await db.transaction.updateMany({
      where: {
        userId,
        logoMerchantKey: merchant.merchantKey,
        OR: [{ imageSource: null, imageId: null }, { imageSource: "auto", imageId: { not: merchant.imageId } }],
      },
      data: { imageId: merchant.imageId, imageSource: "auto" },
    });
    attached += result.count;
    for (const old of replaced) await deleteImageIfUnused(db, old.imageId);
  }
  return attached;
}

/** One pass for a user: file, guess, look up, attach. */
export async function runMerchantLogos(db: Db, userId: string, options: LogoJobOptions = {}): Promise<LogoJobStats> {
  const now = options.now ?? new Date();
  warnIfPublishableKey();
  const filed = await fileTransactions(db, userId, { ...options, now });
  const guessed = await guessDomains(db, userId, options, now);
  const { looked, found } = await lookUpLogos(db, userId, options, now);
  const attached = await applyLogos(db, userId);
  return { filed, guessed, looked, found, attached };
}

// ---------------------------------------------------------------------------
// Corrections by the user: one transaction's merchant, applied to all of its
// automatic logos.

const fail = (status: number, message: string): never => {
  throw Object.assign(new Error(message), { status });
};

/** What a merchant is told apart by: a staged row's text, before it is a transaction. */
export type MerchantSample = { description: string; label?: string | null; categoryName?: string | null };

/** A saved transaction (its id) or a staged row (its text). */
type MerchantSubject = string | MerchantSample;

async function merchantOf(db: Db, userId: string, subject: MerchantSubject) {
  let transaction: { id: string; label: string | null; description: string; logoMerchantKey: string | null; category: { name: string } | null } | null = null;
  if (typeof subject === "string") {
    transaction = await db.transaction.findFirst({
      where: { id: subject, userId },
      select: { id: true, description: true, label: true, logoMerchantKey: true, category: { select: { name: true } } },
    });
    if (!transaction) return fail(404, "Transaction not found");
  }
  const text = transaction
    ? { description: transaction.description, label: transaction.label, categoryName: transaction.category?.name }
    : (subject as MerchantSample);
  let key = transaction?.logoMerchantKey ?? null;
  let sample: { sampleText: string; sampleLabel: string | null; domain: string | null } | null = null;
  if (!key) {
    const match = matchMerchant({ description: text.description, label: text.label ?? null, categoryName: text.categoryName ?? undefined });
    if (match.skip)
      return fail(400, "This entry isn't from a merchant (a transfer, a person, ATM or SimplyGo); set its image instead");
    key = match.key;
    sample = match;
  }
  const merchant = await db.merchantLogo.upsert({
    where: { userId_merchantKey: { userId, merchantKey: key! } },
    create: {
      userId,
      merchantKey: key!,
      sampleText: sample?.sampleText ?? text.description.slice(0, 200),
      sampleLabel: sample?.sampleLabel ?? text.label ?? null,
    },
    update: {},
  });
  return { transactionId: transaction?.id ?? null, merchant };
}

/**
 * Moves a merchant's transactions (and this one, when it is saved) from its old
 * logo to imageId.
 */
async function repointMerchant(db: Db, userId: string, transactionId: string | null, merchantKey: string, imageId: string | null) {
  const previous = await db.transaction.findMany({
    where: { userId, ...ANY_REVIEW, OR: [{ logoMerchantKey: merchantKey, imageSource: "auto" }, ...(transactionId ? [{ id: transactionId }] : [])] },
    select: { imageId: true },
    distinct: ["imageId"],
  });
  if (transactionId)
    await db.transaction.update({
      where: { id: transactionId },
      data: { logoMerchantKey: merchantKey, logoCheckedAt: new Date(), imageId, imageSource: imageId ? "auto" : null },
    });
  await db.transaction.updateMany({
    where: {
      userId,
      logoMerchantKey: merchantKey,
      OR: [{ imageSource: "auto" }, ...(imageId ? [{ imageSource: null, imageId: null }] : [])],
    },
    data: imageId ? { imageId, imageSource: "auto" } : { imageId: null, imageSource: null },
  });
  for (const old of previous) if (old.imageId !== imageId) await deleteImageIfUnused(db, old.imageId);
  // How many of the merchant's entries now show this logo (or none).
  return db.transaction.count({
    where: { userId, ...ANY_REVIEW, logoMerchantKey: merchantKey, imageId, ...(imageId ? {} : { imageSource: null }) },
  });
}

export type MerchantLogoInput = { domain?: string; url?: string; base64?: string };

/**
 * Sets the logo of a transaction's merchant from a website, an image URL or an
 * upload. A staged row (its text) sets its merchant's logo the same way.
 */
export async function setMerchantLogo(
  db: Db,
  userId: string,
  subject: MerchantSubject,
  input: MerchantLogoInput,
  options: { find?: (domain: string) => Promise<LogoResult> } = {},
) {
  const { transactionId, merchant } = await merchantOf(db, userId, subject);
  let png: Buffer;
  let sourceUrl: string | null;
  let domain: string | null = null;
  if (input.domain) {
    domain = cleanDomain(input.domain);
    if (!domain) return fail(400, "Give a website such as grab.com");
    const result = await (options.find ?? ((d: string) => findLogo(d)))(domain!);
    if (!result.found) return fail(422, `No logo found for ${domain}`);
    png = result.png;
    sourceUrl = result.sourceUrl;
  } else {
    const { bytes, sourceUrl: url } = await imageBytesFromInput(input);
    sourceUrl = url;
    try {
      png = await normaliseLogo(bytes);
    } catch (error) {
      // The user chose it: keep it as it is if it's an image at all.
      if (!(error instanceof LogoRejected) || !sniffImageType(bytes)) return fail(415, "Use a PNG, JPEG, GIF or WebP image");
      png = bytes;
    }
  }
  const image = await saveImage(db, userId, png!, { sourceUrl });
  const previousImageId = merchant.imageId;
  await db.merchantLogo.update({
    where: { id: merchant.id },
    data: {
      status: "ready",
      imageId: image.id,
      logoSource: "user",
      note: null,
      checkedAt: new Date(),
      nextAttemptAt: null,
      ...(domain ? { domain, domainSource: "user", confidence: null } : {}),
    },
  });
  const transactions = await repointMerchant(db, userId, transactionId, merchant.merchantKey, image.id);
  if (previousImageId !== image.id) await deleteImageIfUnused(db, previousImageId);
  return { merchantKey: merchant.merchantKey, imageId: image.id, imageUrl: `/api/images/${image.id}`, transactions };
}

/** "No logo for this merchant": clears its automatic logos and never looks it up again. */
export async function clearMerchantLogo(db: Db, userId: string, subject: MerchantSubject) {
  const { transactionId, merchant } = await merchantOf(db, userId, subject);
  await db.merchantLogo.update({
    where: { id: merchant.id },
    data: { status: "cleared", imageId: null, logoSource: "user", note: null, checkedAt: new Date(), nextAttemptAt: null },
  });
  const transactions = await repointMerchant(db, userId, transactionId, merchant.merchantKey, null);
  await deleteImageIfUnused(db, merchant.imageId);
  return { merchantKey: merchant.merchantKey, imageId: null, imageUrl: null, transactions };
}

/**
 * Looks one merchant up again on the next pass: its domain guess and logo, as if new.
 * A logo the user set or cleared is theirs and stays; transactions with an image set
 * by hand are never touched by the job either way.
 */
export async function retryMerchantLogo(db: Db, userId: string, merchantKey: string) {
  const merchant = await db.merchantLogo.findUnique({ where: { userId_merchantKey: { userId, merchantKey } } });
  if (!merchant) return fail(404, "Merchant not found");
  if (merchant!.logoSource === "user")
    return fail(409, "The user set or cleared this merchant's logo; set a new one with set_merchant_logo instead");
  await db.merchantLogo.update({
    where: { id: merchant!.id },
    data: {
      status: "pending",
      attempts: 0,
      nextAttemptAt: null,
      note: null,
      logoDevCheckedAt: null,
      ...(merchant!.domainSource === "user" ? {} : { domain: null, domainSource: null, confidence: null }),
    },
  });
  return { merchantKey, status: "pending" };
}

/** The user's merchants and what was found, for checking the results; search narrows by name. */
export async function listMerchantLogos(db: Db, userId: string, search?: string) {
  const merchants = await db.merchantLogo.findMany({
    where: {
      userId,
      ...(search
        ? { OR: [{ merchantKey: { contains: search, mode: "insensitive" } }, { sampleText: { contains: search, mode: "insensitive" } }, { domain: { contains: search, mode: "insensitive" } }] }
        : {}),
    },
    orderBy: [{ status: "asc" }, { merchantKey: "asc" }],
  });
  const counts = await db.transaction.groupBy({
    by: ["logoMerchantKey"],
    where: { userId, ...ANY_REVIEW, logoMerchantKey: { not: null } },
    _count: { _all: true },
  });
  const countByKey = new Map(counts.map((row) => [row.logoMerchantKey, row._count._all]));
  return merchants.map((merchant) => ({
    merchantKey: merchant.merchantKey,
    sampleText: merchant.sampleText,
    domain: merchant.domain,
    domainSource: merchant.domainSource,
    confidence: merchant.confidence,
    status: merchant.status,
    logoSource: merchant.logoSource,
    note: merchant.note,
    imageUrl: merchant.imageId ? `/api/images/${merchant.imageId}` : null,
    transactions: countByKey.get(merchant.merchantKey) ?? 0,
  }));
}
