import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const money = (n: number) => Number(n.toFixed(4));
const amount = z.number().finite().positive().max(9999999999);
export const costAction = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("split"),
    entryId: z.string(),
    mode: z.enum(["equal", "exact", "shares"]),
    parts: z.array(z.object({ participantId: z.string().min(1).nullable(), value: amount })).max(100),
  }),
  z.object({
    action: z.literal("settle"),
    participantId: z.string(),
    entryId: z.string().optional(),
    walletId: z.string().optional(),
    repaymentId: z.string().optional(),
    amount: amount.optional(),
    rate: amount.optional(),
    date: z.coerce.date().optional(),
  }),
  z.object({ action: z.literal("resolve"), participantId: z.string(), entryId: z.string().optional() }),
]);
export type CostAction = z.infer<typeof costAction>;
type Tx = Prisma.TransactionClient;

export function splitCost(total: number, currency: string, input: Extract<CostAction, { action: "split" }>) {
  const { parts, mode } = input;
  if (new Set(parts.map((p) => p.participantId)).size !== parts.length)
    throw new Error("Choose each person once.");
  const sum = parts.reduce((s, p) => s + p.value, 0);
  if (mode === "exact" && parts.length && money(sum) !== total)
    throw new Error("Include your share so the parts add up to the entry.");
  const unit = ["JPY", "KRW", "VND", "IDR"].includes(currency) ? 1 : 100;
  let used = 0;
  let weight = 0;
  return parts.map((p, i) => {
    weight += mode === "equal" ? 1 : p.value;
    const end =
      i === parts.length - 1
        ? total
        : mode === "exact"
          ? money(weight)
          : Math.round((total * unit * weight) / (mode === "equal" ? parts.length : sum)) / unit;
    const local = money(end - used);
    if (local <= 0) throw new Error("A part is too small.");
    used = end;
    return { participantId: p.participantId, local };
  });
}

export async function setParts(tx: Tx, tripId: string, input: Extract<CostAction, { action: "split" }>) {
  const [entry] = await tx.$queryRaw<{ local: unknown; currency: string }[]>`
    SELECT local_amount AS local, local_currency AS currency FROM trip_entries e
    WHERE id=${input.entryId} AND trip_id=${tripId} AND type='spending' AND source_type <> 'iou'
      AND NOT EXISTS (SELECT FROM trip_entries WHERE shared_from_entry_id=e.id)
      AND NOT EXISTS (SELECT FROM trip_reimbursement_allocations WHERE reimbursed_entry_id=e.id)
      AND NOT EXISTS (SELECT FROM trip_cost_parts WHERE entry_id=e.id AND closed_base>0)
    FOR UPDATE`;
  if (!entry) throw new Error("Only unlinked, unsettled spending you paid can be split.");
  const parts = splitCost(Number(entry.local), entry.currency, input);
  await tx.$executeRaw`DELETE FROM trip_cost_parts WHERE entry_id=${input.entryId}`;
  for (const part of parts) {
    if (!part.participantId) continue;
    const count = await tx.$executeRaw`INSERT INTO trip_cost_parts(entry_id, participant_id, local_amount)
      SELECT ${input.entryId}, id, ${part.local} FROM trip_participants WHERE trip_id=${tripId} AND id=${part.participantId}`;
    if (!count) throw new Error("Choose a person from this trip.");
  }
}

export type CostItem = {
  entryId: string;
  participantId: string;
  description: string;
  currency: string;
  incoming: boolean;
  local: number;
  base: number;
  original: number;
  resolved: number;
};

// Only the actual payer's allocations reduce their part. Cumulative rounding
// keeps even a many-way split equal to the stored base amount.
export async function costItems(tx: Tx, tripId: string): Promise<CostItem[]> {
  const rows = await tx.$queryRaw<CostItem[]>`
    WITH parts AS (
      SELECT p.*, SUM(p.local_amount) OVER (PARTITION BY entry_id ORDER BY participant_id) AS running
      FROM trip_cost_parts p JOIN trip_entries e ON e.id=p.entry_id WHERE e.trip_id=${tripId}
    ), paid AS (
      SELECT a.reimbursed_entry_id AS id, r.counterparty_id, SUM(a.amount_base) AS base,
        SUM(a.reimbursed_local_amount) AS local
      FROM trip_reimbursement_allocations a JOIN trip_entries r ON r.id=a.reimbursement_entry_id
      WHERE a.trip_id=${tripId} GROUP BY 1,2
      UNION ALL
      SELECT a.iou_entry_id, r.counterparty_id, SUM(a.amount_base), SUM(a.iou_local_amount)
      FROM trip_settlement_allocations a JOIN trip_entries r ON r.id=a.settlement_entry_id
      WHERE a.trip_id=${tripId} GROUP BY 1,2
    )
    SELECT e.id AS "entryId", COALESCE(p.participant_id,e.counterparty_id) AS "participantId",
      COALESCE(NULLIF(e.label,''),e.description) AS description, e.local_currency AS currency,
      e.source_type <> 'iou' AS incoming, COALESCE(p.resolved_base,0)::float8 AS resolved,
      (CASE WHEN e.source_type='iou' THEN e.local_amount ELSE p.local_amount END)::float8 AS original,
      (CASE WHEN e.source_type='iou' THEN e.local_amount ELSE p.local_amount END
        - COALESCE(a.local,0) - COALESCE(p.closed_local,0))::float8 AS local,
      (CASE WHEN e.source_type='iou' THEN e.base_amount ELSE
        ROUND(e.base_amount*p.running/e.local_amount,4) - ROUND(e.base_amount*(p.running-p.local_amount)/e.local_amount,4)
        END - COALESCE(a.base,0) - COALESCE(p.closed_base,0))::float8 AS base
    FROM trip_entries e LEFT JOIN parts p ON p.entry_id=e.id
    LEFT JOIN paid a ON a.id=e.id AND a.counterparty_id=COALESCE(p.participant_id,e.counterparty_id)
    WHERE e.trip_id=${tripId} AND e.type='spending' AND (e.source_type='iou' OR p.entry_id IS NOT NULL)
    ORDER BY e.transaction_date,e.created_at,e.id`;
  return rows;
}

export const netBase = (items: CostItem[]) =>
  money(items.reduce((sum, i) => sum + (i.incoming ? i.base : -i.base), 0));

type Portion = Pick<CostItem, "entryId" | "local" | "base" | "incoming">;
export function planPayment(items: CostItem[], currency: string, amount?: number, rate?: number) {
  const net = netBase(items);
  const incoming = net > 0;
  const offsets: Portion[] = [],
    payments: Portion[] = [];
  const open = items.filter((i) => i.base > 0).map((i) => ({ ...i }));
  if (!open.length) throw new Error("Nothing left to settle.");
  function take(i: CostItem, value: number, byLocal = false) {
    const fraction = value / (byLocal ? i.local : i.base);
    const base = money(i.base * fraction),
      local = money(i.local * fraction);
    if (!(base > 0 && local > 0)) throw new Error("This amount is too small.");
    i.local = money(i.local - local);
    i.base = money(i.base - base);
    return { entryId: i.entryId, incoming: i.incoming, local, base };
  }
  // Cancel equal SGD amounts on both sides before moving any money.
  const cancel = money(open.filter((i) => i.incoming !== incoming).reduce((s, i) => s + i.base, 0));
  for (const direction of [true, false]) {
    let left = cancel;
    for (const i of open.filter((i) => i.incoming === direction)) {
      if (!left) break;
      const part = take(i, Math.min(i.base, left));
      offsets.push(part);
      left = money(left - part.base);
    }
  }
  const rest = open.filter((i) => i.base > 0);
  const local = currency !== "SGD" && rest.some((i) => i.currency === currency);
  const candidates = local ? rest.filter((i) => i.currency === currency) : rest;
  const fx = local || currency === "SGD" ? 1 : rate;
  if (rest.length && !fx) throw new Error("Enter the SGD value of one " + currency + ".");
  const total = money(candidates.reduce((s, i) => s + (local ? i.local : i.base), 0));
  let left = amount === undefined ? total : money(amount * (fx || 1));
  if (left > total || (rest.length && !left))
    throw new Error("Payment exceeds the open amount or is too small.");
  const paymentLocal = amount ?? money(total / (fx || 1));
  for (const i of candidates) {
    if (!left) break;
    const part = take(i, Math.min(left, local ? i.local : i.base), local);
    payments.push(part);
    left = money(left - (local ? part.local : part.base));
  }
  return {
    incoming,
    offsets,
    payments,
    paymentLocal,
    paymentBase: money(payments.reduce((s, i) => s + i.base, 0)),
  };
}

export async function settleCost(tx: Tx, tripId: string, input: Exclude<CostAction, { action: "split" }>) {
  const [person] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM trip_participants
    WHERE id=${input.participantId} AND trip_id=${tripId} FOR UPDATE`;
  if (!person) throw new Error("Choose a person from this trip.");
  const items = (await costItems(tx, tripId)).filter(
    (i) => i.participantId === input.participantId && (!input.entryId || i.entryId === input.entryId),
  );
  const resolve = input.action === "resolve";
  const walletId = resolve ? undefined : input.walletId;
  const repaymentId = resolve ? undefined : input.repaymentId;
  let currency = "SGD",
    amount = resolve ? undefined : input.amount;
  let sourceId: string | null = null;
  if (walletId) {
    const [wallet] = await tx.$queryRaw<{ currency: string }[]>`SELECT currency FROM wallets
      WHERE id=${walletId} AND trip_id=${tripId}`;
    if (!wallet) throw new Error("Choose a wallet on this trip.");
    currency = wallet.currency.toUpperCase();
  }
  if (repaymentId) {
    const [credit] = await tx.$queryRaw<{ amount: unknown; source: string }[]>`
      SELECT base_amount AS amount, source_transaction_id AS source FROM trip_entries e
      WHERE id=${repaymentId} AND trip_id=${tripId} AND type='reimbursement'
        AND source_transaction_id IS NOT NULL AND counterparty_id IS NULL AND local_currency='SGD'
        AND NOT EXISTS (SELECT FROM trip_reimbursement_allocations WHERE reimbursement_entry_id=e.id)
      FOR UPDATE`;
    if (!credit || walletId || netBase(items) <= 0) throw new Error("Choose an unused SGD trip repayment.");
    amount = Number(credit.amount);
    sourceId = credit.source;
  }
  const plan = planPayment(items, currency, amount, resolve ? undefined : input.rate);
  const closed = resolve ? [...plan.offsets, ...plan.payments] : plan.offsets;
  for (const part of closed) {
    const resolved = resolve && plan.payments.includes(part) ? part.base : 0;
    await tx.$executeRaw`INSERT INTO trip_cost_parts(entry_id,participant_id,closed_local,closed_base,resolved_base)
      VALUES (${part.entryId},${input.participantId},${part.local},${part.base},${resolved})
      ON CONFLICT(entry_id,participant_id) DO UPDATE SET
        closed_local=trip_cost_parts.closed_local+EXCLUDED.closed_local,
        closed_base=trip_cost_parts.closed_base+EXCLUDED.closed_base,
        resolved_base=trip_cost_parts.resolved_base+EXCLUDED.resolved_base`;
  }
  const touched = items
    .filter((i) => i.base > 0 && [...closed, ...plan.payments].some((p) => p.entryId === i.entryId))
    .map((i) => i.entryId);
  await tx.$executeRaw`UPDATE trip_entries SET metadata=COALESCE(metadata,'{}'::jsonb)||'{"baseAmountLocked":true}'::jsonb
    WHERE id=ANY(${touched}) AND trip_id=${tripId}`;
  if (resolve || !plan.payments.length) return { touched };
  const id = repaymentId || randomUUID();
  const { paymentBase: base, paymentLocal: local, incoming } = plan;
  if (!local || (!walletId && !repaymentId && currency !== "SGD")) throw new Error("Choose a wallet.");
  if (repaymentId) {
    await tx.$executeRaw`UPDATE trip_entries SET counterparty_id=${input.participantId},
      metadata=COALESCE(metadata,'{}'::jsonb)||'{"baseAmountLocked":true,"personPayment":true}'::jsonb
      WHERE id=${id}`;
  } else {
    await tx.$executeRaw`INSERT INTO trip_entries(id,trip_id,wallet_id,source_type,type,transaction_date,
      description,local_currency,local_amount,fx_rate,base_amount,counterparty_id,metadata,created_at)
      VALUES (${id},${tripId},${walletId ?? null},'person_payment',${incoming ? "reimbursement" : "settlement"},
      ${input.date ?? new Date()},${(incoming ? "From " : "To ") + person.name},${currency},${local},${base / local},
      ${base},${input.participantId},'{"baseAmountLocked":true,"personPayment":true}'::jsonb,NOW())`;
  }
  let assigned = 0;
  for (const [index, p] of plan.payments.entries()) {
    if (incoming) {
      const covered =
        index === plan.payments.length - 1
          ? money(local - assigned)
          : currency === items.find((i) => i.entryId === p.entryId)?.currency
            ? p.local
            : money((local * p.base) / base);
      assigned += covered;
      await tx.$executeRaw`INSERT INTO trip_reimbursement_allocations(id,trip_id,reimbursement_entry_id,
        reimbursed_entry_id,amount_base,reimbursing_local_amount,reimbursed_local_amount,
        reimbursing_fx_rate,reimbursed_fx_rate,created_at)
        VALUES(${randomUUID()},${tripId},${id},${p.entryId},${p.base},${covered},${p.local},
          ${p.base / covered},${p.base / p.local},NOW())`;
    } else {
      await tx.$executeRaw`INSERT INTO trip_settlement_allocations(id,trip_id,settlement_entry_id,
        iou_entry_id,iou_local_amount,weight_base,amount_base,created_at)
        VALUES(${randomUUID()},${tripId},${id},${p.entryId},${p.local},${p.base},${p.base},NOW())`;
    }
  }
  return { touched: [...touched, id], sourceId, paymentId: id, walletId };
}
