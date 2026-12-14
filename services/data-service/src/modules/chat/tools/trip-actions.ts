import { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { withDatabase } from "../../../lib/database-context";
import { TripRepository } from "../../trips/trips.repository";
import { TripIouRepository } from "../../trips/trips.ious";
import { money } from "../../trips/trip-gaps";
import { TransactionService } from "../../transactions/transactions.service";
import { ChatError, idSchema } from "../contracts";
import { ActionHandler, PreparedAction, StaleAction, json, stateHash } from "./transactions";

/**
 * Trip changes the assistant proposes and the user approves in Fortuna: creating a
 * trip, linking ledger transactions to it, recording fundings, applying splits, and
 * settling a possible duplicate. Each previews what it will do and goes stale when
 * the records it read change before approval.
 */

type Db = PrismaClient | Prisma.TransactionClient;
const LIST_ITEMS = 25;
const capped = (items: string[]) => (items.length > LIST_ITEMS ? [...items.slice(0, LIST_ITEMS), `…and ${items.length - LIST_ITEMS} more`] : items);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const currency = z.string().regex(/^[A-Za-z]{3}$/).transform((v) => v.toUpperCase());
const amount = z.number().finite().positive().max(9_999_999_999);
const person = z.string().trim().min(1).max(60).nullable();
const splitSchema = z
  .object({
    mode: z.enum(["equal", "exact", "shares"]),
    /** person null is the user. */
    parts: z.array(z.object({ person, value: amount }).strict()).min(1).max(20),
  })
  .strict();

export const createTripSchema = z
  .object({ kind: z.literal("create_trip"), name: z.string().trim().min(1).max(120), startDate: day, endDate: day, notes: z.string().max(2000).optional() })
  .strict()
  .refine((v) => v.endDate >= v.startDate, "The trip ends before it starts");
export const tripLinksSchema = z
  .object({
    kind: z.literal("trip_links"),
    tripId: idSchema,
    items: z
      .array(
        z
          .object({
            transactionId: idSchema,
            entryType: z.enum(["spending", "reimbursement", "funding_in", "funding_out", "settlement"]).default("spending"),
            categoryId: idSchema.nullable().optional(),
            /** Required for funding_in (the wallet it tops up). */
            walletId: idSchema.optional(),
            /** For settlements: who paid the user back. */
            person: z.string().trim().min(1).max(60).optional(),
            sheetRef: z.string().max(200).optional(),
            split: splitSchema.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict();
export const tripFundingsSchema = z
  .object({
    kind: z.literal("trip_fundings"),
    tripId: idSchema,
    fundings: z
      .array(
        z
          .object({
            date: day.optional(),
            walletId: idSchema.optional(),
            /** The wallet by name, created when the trip has none by that name and currency. */
            walletName: z.string().trim().min(1).max(80).optional(),
            sourceType: z.enum(["manual", "bank_wallet_topup", "opening_balance"]).default("manual"),
            bankTransactionId: idSchema.optional(),
            sourceCurrency: currency.default("SGD"),
            sourceAmount: amount,
            destinationCurrency: currency,
            destinationAmount: amount,
            /** SGD value, needed when neither currency is SGD (carried-over cash); derived from the other fundings when left out. */
            baseAmount: amount.optional(),
            sheetRef: z.string().max(200).optional(),
            note: z.string().max(300).optional(),
          })
          .strict()
          .refine((v) => v.walletId || v.walletName, "Give walletId or walletName"),
      )
      .min(1)
      .max(50),
  })
  .strict();
export const tripSplitsSchema = z
  .object({
    kind: z.literal("trip_splits"),
    tripId: idSchema,
    /** Apply the splits the sheet gave the entries staged from it. */
    fromSheet: z.boolean().default(false),
    splits: z
      .array(z.object({ entryId: idSchema.optional(), sheetRef: z.string().max(200).optional(), split: splitSchema }).strict())
      .max(500)
      .default([]),
  })
  .strict()
  .refine((v) => v.fromSheet || v.splits.length, "Give splits or fromSheet");
export const resolveDuplicateSchema = z
  .object({
    kind: z.literal("resolve_duplicate"),
    keepId: idSchema,
    otherId: idSchema,
    action: z.enum(["delete_other", "keep_both"]),
  })
  .strict()
  .refine((v) => v.keepId !== v.otherId, "Choose two different transactions");

export const TRIP_ACTION_KINDS = ["create_trip", "trip_links", "trip_fundings", "trip_splits", "resolve_duplicate"] as const;

async function ownedTrip(db: Db, userId: string, tripId: string) {
  const trip = await db.trip.findFirst({ where: { id: tripId, userId }, select: { id: true, name: true, baseCurrency: true, startDate: true } });
  if (!trip) throw new ChatError(404, "Trip not found");
  return trip;
}

async function lockTrip(tx: Prisma.TransactionClient, userId: string, tripId: string) {
  await tx.$queryRaw`SELECT id FROM trips WHERE id = ${tripId} AND user_id = ${userId} FOR UPDATE`;
}

async function participantIds(userId: string, tripId: string, names: Array<string | null>) {
  const existing = await TripIouRepository.listParticipants(userId, tripId);
  const ids = new Map(existing.map((p) => [p.name.toLowerCase(), p.id]));
  for (const name of new Set(names.filter((n): n is string => Boolean(n)))) {
    if (!ids.has(name.toLowerCase())) ids.set(name.toLowerCase(), (await TripIouRepository.createParticipant(userId, tripId, name)).id);
  }
  return (name: string | null) => (name === null ? null : ids.get(name.toLowerCase()) ?? null);
}

async function applySplit(userId: string, tripId: string, entryId: string, split: z.infer<typeof splitSchema>, idOf: (name: string | null) => string | null) {
  // A row that is the user's alone needs no parts.
  if (split.parts.every((part) => part.person === null)) return;
  await TripRepository.changeCosts(userId, tripId, {
    action: "split",
    entryId,
    mode: split.mode,
    parts: split.parts.map((part) => ({ participantId: idOf(part.person), value: part.value })),
  });
}

const splitText = (split: z.infer<typeof splitSchema>) =>
  split.parts.map((p) => `${p.person ?? "you"} ${split.mode === "shares" ? `${p.value}%` : p.value}`).join(", ");

/** Create a trip (SGD-based). */
class CreateTripAction implements ActionHandler {
  constructor(private db: PrismaClient) {}
  private snapshot(db: Db, userId: string) {
    return db.trip.findMany({ where: { userId }, orderBy: { id: "asc" }, select: { id: true, name: true, startDate: true, endDate: true } });
  }
  async prepare(userId: string, raw: unknown): Promise<PreparedAction> {
    const input = createTripSchema.parse(raw);
    const trips = await this.snapshot(this.db, userId);
    const overlapping = trips.filter(
      (t) => t.startDate.toISOString().slice(0, 10) <= input.endDate && (!t.endDate || t.endDate.toISOString().slice(0, 10) >= input.startDate),
    );
    return {
      kind: input.kind,
      arguments: json(input),
      stateHash: stateHash(trips),
      preview: json({
        title: `Create the trip ${input.name}`,
        detail: `${input.startDate} to ${input.endDate}, in SGD`,
        facts: { name: input.name, starts: input.startDate, ends: input.endDate, baseCurrency: "SGD" },
        lists: overlapping.length ? [{ heading: "Trips that already overlap these dates", items: overlapping.map((t) => t.name) }] : [],
        note: overlapping.length ? "Another trip covers some of these dates; approve only if this is a different trip." : undefined,
      }),
    };
  }
  async execute(tx: Prisma.TransactionClient, userId: string, raw: unknown, expectedHash: string) {
    const input = createTripSchema.parse(raw);
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    if (stateHash(await this.snapshot(tx, userId)) !== expectedHash) throw new StaleAction("The user's trips changed since the preview");
    const trip = await TripRepository.createTrip(userId, {
      name: input.name,
      startDate: new Date(`${input.startDate}T00:00:00Z`),
      endDate: new Date(`${input.endDate}T00:00:00Z`),
      baseCurrency: "SGD",
      notes: input.notes,
    } as never);
    return json({ tripId: (trip as { id: string }).id, name: input.name });
  }
}

/** Link main-ledger transactions to a trip (Add from bank), with category, wallet, person and split. */
class TripLinksAction implements ActionHandler {
  constructor(private db: PrismaClient) {}
  private async snapshot(db: Db, userId: string, input: z.infer<typeof tripLinksSchema>) {
    const ids = input.items.map((item) => item.transactionId);
    // Only what this proposal depends on: other wallets or people added meanwhile don't make it stale.
    const walletIds = input.items.map((item) => item.walletId).filter((id): id is string => Boolean(id));
    const [transactions, entries, fundings, wallets, categories] = await Promise.all([
      db.transaction.findMany({
        where: { userId, id: { in: ids } },
        orderBy: { id: "asc" },
        select: { id: true, date: true, description: true, label: true, amountIn: true, amountOut: true, currency: true, updatedAt: true },
      }),
      db.tripEntry.findMany({ where: { sourceTransactionId: { in: ids } }, orderBy: { id: "asc" }, select: { id: true, tripId: true, sourceTransactionId: true } }),
      db.tripFunding.findMany({ where: { bankTransactionId: { in: ids } }, orderBy: { id: "asc" }, select: { id: true, tripId: true, bankTransactionId: true } }),
      db.wallet.findMany({ where: { tripId: input.tripId, id: { in: walletIds } }, orderBy: { id: "asc" }, select: { id: true, name: true, currency: true } }),
      db.category.findMany({
        where: { userId, id: { in: input.items.map((i) => i.categoryId).filter((c): c is string => Boolean(c)) } },
        orderBy: { id: "asc" },
        select: { id: true, name: true },
      }),
    ]);
    return { transactions, entries, fundings, wallets, categories };
  }
  async prepare(userId: string, raw: unknown): Promise<PreparedAction> {
    const input = tripLinksSchema.parse(raw);
    if (new Set(input.items.map((i) => i.transactionId)).size !== input.items.length) throw new ChatError(400, "Each transaction can be linked once");
    const trip = await ownedTrip(this.db, userId, input.tripId);
    const state = await this.snapshot(this.db, userId, input);
    const byId = new Map(state.transactions.map((t) => [t.id, t]));
    const used = new Set([...state.entries.map((e) => e.sourceTransactionId), ...state.fundings.map((f) => f.bankTransactionId)]);
    const categoryName = new Map(state.categories.map((c) => [c.id, c.name]));
    for (const item of input.items) {
      const transaction = byId.get(item.transactionId);
      if (!transaction) throw new ChatError(404, `Transaction ${item.transactionId} not found`);
      if (used.has(item.transactionId)) throw new ChatError(409, `${transaction.description} is already part of a trip`);
      if (transaction.currency.toUpperCase() !== trip.baseCurrency.toUpperCase())
        throw new ChatError(400, `${transaction.description} is in ${transaction.currency}; only SGD ledger rows can be linked. Add it as a trip entry with a rate instead.`);
      if (item.categoryId && !categoryName.has(item.categoryId)) throw new ChatError(404, `Category ${item.categoryId} not found`);
      if (item.entryType === "funding_in" && !item.walletId) throw new ChatError(400, `${transaction.description}: a top-up needs the wallet it funds (walletId)`);
      if (item.walletId && !state.wallets.some((w) => w.id === item.walletId)) throw new ChatError(404, "Wallet not found on this trip");
      if (item.entryType === "settlement" && !item.person) throw new ChatError(400, `${transaction.description}: a repayment needs the person (person)`);
    }
    const line = (item: z.infer<typeof tripLinksSchema>["items"][number]) => {
      const t = byId.get(item.transactionId)!;
      const value = Number(t.amountOut ?? 0) > 0 ? `-${money(Number(t.amountOut), t.currency)}` : `+${money(Number(t.amountIn), t.currency)}`;
      return [
        `${t.date.toISOString().slice(0, 10)} ${t.label || t.description} ${value}`,
        item.categoryId ? categoryName.get(item.categoryId) : null,
        item.entryType === "funding_in" ? `top-up of ${state.wallets.find((w) => w.id === item.walletId)?.name}` : null,
        item.entryType === "settlement" ? `repayment from ${item.person}` : null,
        item.split ? `split ${splitText(item.split)}` : null,
        item.sheetRef ? `sheet ${item.sheetRef}` : null,
      ]
        .filter(Boolean)
        .join(" · ");
    };
    const groups: Array<[string, string]> = [
      ["spending", "Spending"],
      ["funding_in", "Top-ups and funding"],
      ["reimbursement", "Refunds and money back"],
      ["funding_out", "Money moved out of the trip"],
      ["settlement", "Repayments from people"],
    ];
    const participants = await this.db.tripParticipant.findMany({ where: { tripId: input.tripId }, select: { name: true } });
    const newPeople = [
      ...new Set(input.items.flatMap((i) => [i.person ?? null, ...(i.split?.parts.map((p) => p.person) ?? [])]).filter((n): n is string => Boolean(n))),
    ].filter((name) => !participants.some((p) => p.name.toLowerCase() === name.toLowerCase()));
    return {
      kind: input.kind,
      arguments: json(input),
      stateHash: stateHash(state),
      preview: json({
        title: `Link ${input.items.length} bank transaction${input.items.length === 1 ? "" : "s"} to ${trip.name}`,
        detail: "Adds them to the trip as from bank; the bank rows stay in the ledger.",
        facts: { trip: trip.name, transactions: input.items.length, ...(newPeople.length ? { newPeople: newPeople.join(", ") } : {}) },
        lists: groups
          .map(([type, heading]) => ({ heading, items: capped(input.items.filter((i) => i.entryType === type).map(line)) }))
          .filter((list) => list.items.length),
      }),
    };
  }
  async execute(tx: Prisma.TransactionClient, userId: string, raw: unknown, expectedHash: string) {
    const input = tripLinksSchema.parse(raw);
    await lockTrip(tx, userId, input.tripId);
    await tx.$queryRaw`SELECT id FROM transactions WHERE user_id = ${userId} AND id IN (${Prisma.join(input.items.map((i) => i.transactionId))}) ORDER BY id FOR UPDATE`;
    if (stateHash(await this.snapshot(tx, userId, input)) !== expectedHash) throw new StaleAction("The transactions or the trip changed since the preview");
    const idOf = await participantIds(userId, input.tripId, input.items.flatMap((i) => [i.person ?? null, ...(i.split?.parts.map((p) => p.person) ?? [])]));
    const result = await TripRepository.addEntriesFromSourceTransactions(userId, input.tripId, {
      items: input.items.map((item) => ({
        transactionId: item.transactionId,
        entryType: item.entryType,
        categoryId: item.categoryId ?? null,
        ...(item.walletId ? { walletId: item.walletId } : {}),
        counterpartyId: item.person ? idOf(item.person) : null,
      })),
    });
    let split = 0;
    for (const item of input.items) {
      const entry = await tx.tripEntry.findFirst({ where: { tripId: input.tripId, sourceTransactionId: item.transactionId }, select: { id: true, metadata: true } });
      if (entry && item.sheetRef)
        await tx.tripEntry.update({ where: { id: entry.id }, data: { metadata: json({ ...((entry.metadata as object) || {}), sheetRef: item.sheetRef }) } });
      if (entry && item.split && item.entryType === "spending") {
        await applySplit(userId, input.tripId, entry.id, item.split, idOf);
        split += 1;
      }
    }
    return json({ tripId: input.tripId, created: (result as { created?: unknown }).created ?? null, split });
  }
}

/** Record fundings of a trip's wallets: cash exchanges, top-ups and carried-over money. */
class TripFundingsAction implements ActionHandler {
  constructor(private db: PrismaClient) {}
  private async snapshot(db: Db, input: z.infer<typeof tripFundingsSchema>) {
    const bankIds = input.fundings.map((f) => f.bankTransactionId).filter((id): id is string => Boolean(id));
    const [wallets, fundings, bank] = await Promise.all([
      db.wallet.findMany({ where: { tripId: input.tripId }, orderBy: { id: "asc" }, select: { id: true, name: true, currency: true } }),
      db.tripFunding.findMany({ where: { tripId: input.tripId }, orderBy: { id: "asc" }, select: { id: true, metadata: true, bankTransactionId: true } }),
      db.transaction.findMany({
        where: { id: { in: bankIds } },
        orderBy: { id: "asc" },
        select: { id: true, userId: true, amountOut: true, updatedAt: true, tripFundings: { select: { id: true } }, tripEntries: { select: { id: true } } },
      }),
    ]);
    return { wallets, fundings: fundings.map((f) => [f.id, (f.metadata as any)?.sheetRef ?? null, f.bankTransactionId]), bank };
  }
  /** SGD value of money in neither SGD nor the base: at the rate the proposal's own exchanges paid. */
  private resolved(input: z.infer<typeof tripFundingsSchema>) {
    const rates = new Map<string, { sgd: number; local: number }>();
    for (const f of input.fundings)
      if (f.sourceCurrency === "SGD" && f.destinationCurrency !== "SGD") {
        const r = rates.get(f.destinationCurrency) ?? { sgd: 0, local: 0 };
        rates.set(f.destinationCurrency, { sgd: r.sgd + f.sourceAmount, local: r.local + f.destinationAmount });
      }
    return input.fundings.map((f) => {
      if (f.sourceCurrency === "SGD" || f.destinationCurrency === "SGD" || f.baseAmount) return f;
      const rate = rates.get(f.destinationCurrency);
      if (!rate) throw new ChatError(400, `Give baseAmount (its SGD value) for the ${f.destinationCurrency} ${f.destinationAmount} funding`);
      return { ...f, baseAmount: Math.round(((f.destinationAmount * rate.sgd) / rate.local) * 100) / 100 };
    });
  }
  async prepare(userId: string, raw: unknown): Promise<PreparedAction> {
    const input = tripFundingsSchema.parse(raw);
    const trip = await ownedTrip(this.db, userId, input.tripId);
    const state = await this.snapshot(this.db, input);
    for (const f of input.fundings) {
      if (f.walletId && !state.wallets.some((w) => w.id === f.walletId)) throw new ChatError(404, "Wallet not found on this trip");
      if (f.bankTransactionId) {
        const bank = state.bank.find((b) => b.id === f.bankTransactionId);
        if (!bank || bank.userId !== userId) throw new ChatError(404, "Bank transaction not found");
        if (bank.tripFundings.length || bank.tripEntries.length) throw new ChatError(409, "That bank transaction is already part of a trip");
      }
    }
    const fundings = this.resolved(input);
    const recorded = new Set(state.fundings.map(([, ref]) => ref).filter(Boolean));
    const walletLabel = (f: (typeof fundings)[number]) =>
      f.walletId ? state.wallets.find((w) => w.id === f.walletId)!.name : `${f.walletName}${state.wallets.some((w) => w.name.toLowerCase() === f.walletName!.toLowerCase() && w.currency === f.destinationCurrency) ? "" : " (new wallet)"}`;
    const lines = fundings.map((f) =>
      [
        f.date ?? "undated",
        `${money(f.destinationAmount, f.destinationCurrency)} into ${walletLabel(f)}`,
        f.sourceType === "opening_balance" ? `carried over, valued ${money(f.baseAmount ?? f.sourceAmount, "SGD")}` : `for ${money(f.sourceAmount, f.sourceCurrency)}`,
        f.bankTransactionId ? "paid by a bank transaction" : null,
        f.sheetRef ? `sheet ${f.sheetRef}${recorded.has(f.sheetRef) ? " (already recorded, skipped)" : ""}` : null,
      ]
        .filter(Boolean)
        .join(" · "),
    );
    return {
      kind: input.kind,
      arguments: json({ ...input, fundings }),
      stateHash: stateHash(state),
      preview: json({
        title: `Record ${fundings.length} funding${fundings.length === 1 ? "" : "s"} for ${trip.name}`,
        facts: { trip: trip.name, fundings: fundings.length },
        lists: [{ heading: "Fundings", items: capped(lines) }],
        note: "Wallet spending is valued at the rate its fundings paid, except entries with their own SGD value.",
      }),
    };
  }
  async execute(tx: Prisma.TransactionClient, userId: string, raw: unknown, expectedHash: string) {
    const input = tripFundingsSchema.parse(raw);
    await lockTrip(tx, userId, input.tripId);
    if (stateHash(await this.snapshot(tx, input)) !== expectedHash) throw new StaleAction("The trip's wallets or fundings changed since the preview");
    const state = await this.snapshot(tx, input);
    const recorded = new Set(state.fundings.map(([, ref]) => ref).filter(Boolean));
    const wallets = [...state.wallets];
    const created: string[] = [];
    for (const f of input.fundings) {
      if (f.sheetRef && recorded.has(f.sheetRef)) continue;
      let walletId = f.walletId;
      if (!walletId) {
        const found = wallets.find((w) => w.name.toLowerCase() === f.walletName!.toLowerCase() && w.currency.toUpperCase() === f.destinationCurrency);
        walletId = found?.id ?? ((await TripRepository.createWallet(userId, input.tripId, { name: f.walletName!, currency: f.destinationCurrency })) as { id: string }).id;
        if (!found) wallets.push({ id: walletId, name: f.walletName!, currency: f.destinationCurrency });
      }
      const result = await TripRepository.createFunding(userId, {
        tripId: input.tripId,
        walletId,
        bankTransactionId: f.bankTransactionId ?? null,
        sourceType: f.sourceType,
        sourceCurrency: f.sourceCurrency,
        sourceAmount: f.sourceAmount,
        destinationCurrency: f.destinationCurrency,
        destinationAmount: f.destinationAmount,
        baseAmount: f.baseAmount ?? null,
        metadata: json({ ...(f.date ? { originalDate: f.date } : {}), ...(f.sheetRef ? { sheetRef: f.sheetRef } : {}), ...(f.note ? { note: f.note } : {}) }),
      });
      created.push(result.funding.id);
    }
    return json({ tripId: input.tripId, created });
  }
}

/** Split trip spending between the user and others, from the sheet or as given. */
class TripSplitsAction implements ActionHandler {
  constructor(private db: PrismaClient) {}
  private async entries(db: Db, tripId: string) {
    return db.tripEntry.findMany({
      where: { tripId, type: "spending" },
      orderBy: { id: "asc" },
      select: { id: true, description: true, localAmount: true, localCurrency: true, metadata: true, costParts: { select: { participantId: true, localAmount: true } } },
    });
  }
  private async plan(db: Db, input: z.infer<typeof tripSplitsSchema>) {
    const entries = await this.entries(db, input.tripId);
    const byRef = new Map(entries.filter((e) => (e.metadata as any)?.sheetRef).map((e) => [(e.metadata as any).sheetRef as string, e]));
    const byId = new Map(entries.map((e) => [e.id, e]));
    const splits: Array<{ entryId: string; split: z.infer<typeof splitSchema>; label: string }> = [];
    for (const s of input.splits) {
      const entry = s.entryId ? byId.get(s.entryId) : s.sheetRef ? byRef.get(s.sheetRef) : undefined;
      if (!entry) throw new ChatError(404, `Trip entry ${s.entryId ?? s.sheetRef} not found (stage and commit the sheet first)`);
      splits.push({ entryId: entry.id, split: s.split, label: entry.description });
    }
    if (input.fromSheet) {
      const given = new Set(splits.map((s) => s.entryId));
      for (const entry of entries) {
        const sheetSplit = (entry.metadata as any)?.sheetSplit;
        if (given.has(entry.id) || !sheetSplit || entry.costParts.length) continue;
        const parsed = splitSchema.safeParse({ mode: sheetSplit.mode, parts: sheetSplit.parts });
        if (parsed.success && !parsed.data.parts.every((p) => p.person === null)) splits.push({ entryId: entry.id, split: parsed.data, label: entry.description });
      }
    }
    return { entries, splits };
  }
  async prepare(userId: string, raw: unknown): Promise<PreparedAction> {
    const input = tripSplitsSchema.parse(raw);
    const trip = await ownedTrip(this.db, userId, input.tripId);
    const { entries, splits } = await this.plan(this.db, input);
    if (!splits.length) throw new ChatError(400, "Nothing to split: no entries from the sheet with a split, or they're split already");
    const participants = await this.db.tripParticipant.findMany({ where: { tripId: input.tripId }, orderBy: { id: "asc" }, select: { id: true, name: true } });
    const people = [...new Set(splits.flatMap((s) => s.split.parts.map((p) => p.person)).filter((n): n is string => Boolean(n)))];
    return {
      kind: input.kind,
      arguments: json({ kind: input.kind, tripId: input.tripId, fromSheet: false, splits: splits.map((s) => ({ entryId: s.entryId, split: s.split })) }),
      stateHash: stateHash({ entries: entries.filter((e) => splits.some((s) => s.entryId === e.id)), participants }),
      preview: json({
        title: `Split ${splits.length} ${trip.name} entr${splits.length === 1 ? "y" : "ies"}`,
        facts: {
          trip: trip.name,
          entries: splits.length,
          people: people.join(", "),
          ...(people.some((p) => !participants.some((x) => x.name.toLowerCase() === p.toLowerCase())) ? { newPeople: people.filter((p) => !participants.some((x) => x.name.toLowerCase() === p.toLowerCase())).join(", ") } : {}),
        },
        lists: [{ heading: "Splits", items: capped(splits.map((s) => `${s.label}: ${splitText(s.split)}`)) }],
        note: "Their shares become what they owe you; see the trip's balances.",
      }),
    };
  }
  async execute(tx: Prisma.TransactionClient, userId: string, raw: unknown, expectedHash: string) {
    const input = tripSplitsSchema.parse(raw);
    await lockTrip(tx, userId, input.tripId);
    const { entries, splits } = await this.plan(tx, input);
    const participants = await tx.tripParticipant.findMany({ where: { tripId: input.tripId }, orderBy: { id: "asc" }, select: { id: true, name: true } });
    if (stateHash({ entries: entries.filter((e) => splits.some((s) => s.entryId === e.id)), participants }) !== expectedHash)
      throw new StaleAction("The trip's entries or people changed since the preview");
    const idOf = await participantIds(userId, input.tripId, splits.flatMap((s) => s.split.parts.map((p) => p.person)));
    for (const s of splits) await applySplit(userId, input.tripId, s.entryId, s.split, idOf);
    return json({ tripId: input.tripId, split: splits.length });
  }
}

/** Settle a possible duplicate: delete the second copy, or mark the two as different. */
class ResolveDuplicateAction implements ActionHandler {
  constructor(private db: PrismaClient) {}
  private snapshot(db: Db, userId: string, ids: string[]) {
    return db.transaction.findMany({
      where: { userId, id: { in: ids } },
      orderBy: { id: "asc" },
      select: { id: true, date: true, description: true, label: true, amountIn: true, amountOut: true, currency: true, accountIdentifier: true, metadata: true, updatedAt: true },
    });
  }
  async prepare(userId: string, raw: unknown): Promise<PreparedAction> {
    const input = resolveDuplicateSchema.parse(raw);
    const rows = await this.snapshot(this.db, userId, [input.keepId, input.otherId]);
    if (rows.length !== 2) throw new ChatError(404, "Transaction not found");
    const describe = (id: string) => {
      const t = rows.find((r) => r.id === id)!;
      return `${t.date.toISOString().slice(0, 10)} ${t.label || t.description} ${Number(t.amountOut ?? 0) > 0 ? `-${money(Number(t.amountOut), t.currency)}` : `+${money(Number(t.amountIn), t.currency)}`}${t.accountIdentifier ? ` · ••••${t.accountIdentifier.slice(-4)}` : ""}`;
    };
    return {
      kind: input.kind,
      arguments: json(input),
      stateHash: stateHash(rows),
      preview: json({
        title: input.action === "delete_other" ? "Delete a duplicate transaction" : "Keep both transactions",
        facts: { keep: describe(input.keepId), [input.action === "delete_other" ? "delete" : "alsoKeep"]: describe(input.otherId) },
        note:
          input.action === "delete_other"
            ? "The deleted copy's reimbursement links and trip links go with it; the kept one is unchanged."
            : "They stop being suggested as duplicates of each other.",
      }),
    };
  }
  async execute(tx: Prisma.TransactionClient, userId: string, raw: unknown, expectedHash: string) {
    const input = resolveDuplicateSchema.parse(raw);
    await tx.$queryRaw`SELECT id FROM transactions WHERE user_id = ${userId} AND id IN (${input.keepId}, ${input.otherId}) ORDER BY id FOR UPDATE`;
    const rows = await this.snapshot(tx, userId, [input.keepId, input.otherId]);
    if (rows.length !== 2 || stateHash(rows) !== expectedHash) throw new StaleAction("The transactions changed since the preview");
    if (input.action === "delete_other") {
      await TransactionService.deleteTransaction(input.otherId, userId);
      return json({ deleted: input.otherId, kept: input.keepId });
    }
    for (const row of rows) {
      const metadata = (row.metadata as Record<string, unknown> | null) || {};
      const other = row.id === input.keepId ? input.otherId : input.keepId;
      const already = Array.isArray(metadata.notDuplicateOf) ? (metadata.notDuplicateOf as string[]) : [];
      await tx.transaction.update({ where: { id: row.id }, data: { metadata: json({ ...metadata, notDuplicateOf: [...new Set([...already, other])] }) } });
    }
    return json({ keptBoth: [input.keepId, input.otherId] });
  }
}

/** The handler for a trip or duplicate proposal kind, or null for other kinds. */
export function tripActionHandler(db: PrismaClient, kind: string | undefined): ActionHandler | null {
  const wrap = (handler: ActionHandler): ActionHandler => ({
    prepare: (userId, input) => withDatabase(db, () => handler.prepare(userId, input)),
    execute: (tx, userId, input, hash, override) => handler.execute(tx, userId, input, hash, override),
  });
  if (kind === "create_trip") return wrap(new CreateTripAction(db));
  if (kind === "trip_links") return wrap(new TripLinksAction(db));
  if (kind === "trip_fundings") return wrap(new TripFundingsAction(db));
  if (kind === "trip_splits") return wrap(new TripSplitsAction(db));
  if (kind === "resolve_duplicate") return wrap(new ResolveDuplicateAction(db));
  return null;
}
