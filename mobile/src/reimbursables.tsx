import { EMPTY } from "../../frontend/shared/glossary";
import React, { useEffect, useState } from "react";
import { RefreshControl, View } from "react-native";
import { useApi, useResource } from "./api";
import {
  Button, Card, Checkbox, Choice, DateField, fmtDate, Input, money, notice, Screen, Section, Segmented, Sheet, State, styles, toast, Txt,
} from "./ui";
import {
  flagFromRow, linksTotal, MATCH_LABELS, MATCH_ORDERS, proposalSummary, reimbursementInput, type MatchOrder, type ReimbursableFlag,
  type ReimbursableSummary, type ReimbursementOverview, type RepaymentLink, type RepaymentMatch, type RepaymentProposal,
} from "../../frontend/shared/reimbursables";

const EPS = 0.005;
const round2 = (value: number) => Math.round(value * 100) / 100;

export function ReimbursableSheet({ visible, ids, current, amountOut, onClose, onSaved }: {
  visible: boolean;
  ids: string[];
  current?: ReimbursableFlag | null;
  amountOut?: number;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { call } = useApi();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setAmount(current && current.owed !== amountOut ? current.owed.toFixed(2) : "");
    setNote(current?.note || "");
  }, [visible, current?.owed, current?.note, amountOut]);
  const save = async (clear = false) => {
    setSaving(true);
    try {
      if (clear) await call("clearTransactionsReimbursable", ids);
      else {
        const result = await call("setTransactionsReimbursable", { ids, ...reimbursementInput(amount, note, amountOut) });
        if (result.skipped.length) toast(result.skipped.length + " skipped");
      }
      onClose();
      await onSaved();
    } catch (error) {
      notice(error);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Sheet visible={visible} title="Reimbursable" onClose={onClose}>
      <Txt>Amount owed{ids.length > 1 ? " per expense" : ""} (optional)</Txt>
      <Input value={amount} onChangeText={setAmount} placeholder="Full amount" keyboardType="decimal-pad" />
      <Txt>Note (optional)</Txt>
      <Input value={note} onChangeText={setNote} placeholder="Who owes it?" maxLength={500} />
      <Button title={current ? "Save" : "Mark reimbursable"} loading={saving} onPress={() => void save()} />
      {!!current && <Button secondary title="Unmark" disabled={saving} onPress={() => void save(true)} />}
    </Sheet>
  );
}

export function ReimbursableSection({ transaction, onChanged }: { transaction: any; onChanged: () => Promise<void> }) {
  const [visible, setVisible] = useState(false);
  const flag = flagFromRow(transaction);
  return (
    <View style={{ gap: 8 }}>
      {flag && <Txt>Reimbursable · {money(flag.owed)} {flag.note}</Txt>}
      <Button title={flag ? "Edit reimbursable" : "Reimbursable…"} secondary onPress={() => setVisible(true)} />
      <ReimbursableSheet visible={visible} ids={[transaction.id]} current={flag} amountOut={Number(transaction.amountOut)}
        onClose={() => setVisible(false)} onSaved={onChanged} />
    </View>
  );
}

/**
 * Links covering only part of a payment: what the rest is (Income, Transfer,
 * Internal…), so it isn't unused reimbursement money, or leave it unused.
 */
export function RestSheet({ visible, amountIn, linked, busy, onSave, onClose }: {
  visible: boolean;
  amountIn: number;
  linked: number;
  busy: boolean;
  onSave: (categoryId: string | null) => void;
  onClose: () => void;
}) {
  const categories = useResource<Array<{ id: string; name: string; color?: string }>>(visible ? "getCategories" : "", { scope: "main" });
  const usable = (categories.data || []).filter((c) => c.name !== "Reimbursement");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  useEffect(() => {
    if (!categoryId && usable.length) setCategoryId(usable.find((c) => c.name === "Income")?.id ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usable.length]);
  return (
    <Sheet visible={visible} title="What is the rest?" onClose={onClose}>
      <Txt>Linking {money(linked)}. What is the other {money(round2(amountIn - linked))} of {money(amountIn)}?</Txt>
      <Choice label="Category" value={categoryId} options={usable.map((c) => ({ label: c.name, value: c.id, color: c.color, icon: (c as { icon?: string | null }).icon ?? null }))} onChange={setCategoryId} />
      <Button title="Save" loading={busy} disabled={!categoryId} onPress={() => onSave(categoryId)} />
      <Button secondary title="Leave as unused money in" disabled={busy} onPress={() => onSave(null)} />
    </Sheet>
  );
}

/** Confirms links, asking what the rest is when they cover only part of the payment. */
export function useConfirmRepayment(transactionId: string, onDone: () => void | Promise<void>, markReviewed = true) {
  const { call } = useApi();
  const [pending, setPending] = useState<{ links: RepaymentLink[]; base: number; replace: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const confirm = async (links: RepaymentLink[], replace: boolean, remainderCategoryId?: string | null) => {
    setBusy(true);
    try {
      const result = await call("confirmRepaymentLinks", transactionId, links, markReviewed, {
        replace,
        ...(remainderCategoryId !== undefined ? { remainderCategoryId } : {}),
      });
      setPending(null);
      toast(`Linked ${money(linksTotal(links))}${result.rest?.category ? ` · rest is ${result.rest.category.name}` : ""}`);
      if (result.warnings?.length) toast(result.warnings.join(" "), "amber");
      await onDone();
    } catch (error) {
      notice(error);
    } finally {
      setBusy(false);
    }
  };
  /** base: what the links may use (the payment, or what is still unused of it). */
  const choose = (links: RepaymentLink[], base: number, replace = false) => {
    if (linksTotal(links) < base - EPS) setPending({ links, base, replace });
    else void confirm(links, replace);
  };
  const sheet = (
    <RestSheet visible={!!pending} amountIn={pending?.base ?? 0} linked={pending ? linksTotal(pending.links) : 0} busy={busy}
      onClose={() => setPending(null)} onSave={(categoryId) => pending && void confirm(pending.links, pending.replace, categoryId)} />
  );
  return { choose, busy, sheet };
}

/**
 * Money in that looks like a repayment, in review: one line, with Accept,
 * Review… (the link picker with the suggestion ticked), Not a repayment (never
 * suggested again) and Later (left for the Reimbursements tab).
 */
export function RepaymentProposalCard({ proposal, title, navigation, onConfirmed }: {
  proposal: RepaymentProposal;
  title: string;
  navigation: any;
  onConfirmed: () => Promise<void>;
}) {
  const { call } = useApi();
  const [saving, setSaving] = useState(false);
  const total = proposal.total ?? linksTotal(proposal.links);
  const available = proposal.available ?? total + proposal.unallocated;
  const amountIn = proposal.amountIn ?? available;
  const { choose, busy, sheet } = useConfirmRepayment(proposal.transactionId, onConfirmed);
  const act = async (operation: string, message: string) => {
    setSaving(true);
    try {
      await call(operation, proposal.transactionId);
      toast(message);
      await onConfirmed();
    } catch (error) {
      notice(error);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card>
      <Txt bold>{proposalSummary(total, proposal.links.length, money)}</Txt>
      <Txt muted size={12}>
        {MATCH_LABELS[proposal.match]}
        {available - total > EPS ? ` · ${money(available - total)} of ${money(available)} isn't matched` : ""}
      </Txt>
      <View style={[styles.row, { gap: 8, flexWrap: "wrap" }]}>
        <Button compact title="Accept" loading={busy} disabled={saving}
          onPress={() => choose(proposal.links.map(({ transactionId, amount }) => ({ transactionId, amount })), available)} />
        <Button compact secondary title="Review…" disabled={saving || busy}
          onPress={() => navigation.navigate("LinkPicker", {
            subject: { transactionId: proposal.transactionId }, mode: "expenses", title,
            initial: proposal.links, confirm: { amountIn },
          })} />
        <Button compact secondary title="Not a repayment" disabled={saving || busy}
          onPress={() => void act("dismissRepaymentSuggestion", "Won't be suggested again")} />
        <Button compact ghost title="Later" disabled={saving || busy}
          onPress={() => void act("deferRepaymentSuggestion", "Left for Reimbursements")} />
      </View>
      {sheet}
    </Card>
  );
}

/**
 * Full matching of unused money in: the owed items dated before it, ticked
 * in the order picked, with editable amounts and a running total.
 */
export function RepaymentMatchPanel({ transactionId, onDone, onClose }: { transactionId: string; onDone: () => Promise<void>; onClose: () => void }) {
  const { call } = useApi();
  const [order, setOrder] = useState<MatchOrder>("oldest_first");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [scope, setScope] = useState<"named" | "all" | undefined>(undefined);
  const [data, setData] = useState<RepaymentMatch | null>(null);
  const [ticked, setTicked] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const { choose, busy, sheet } = useConfirmRepayment(transactionId, onDone, false);
  useEffect(() => {
    let live = true;
    setLoading(true);
    call<RepaymentMatch>("matchRepayment", {
      transactionId, order, ...(order === "date_range" ? { dateFrom, dateTo } : {}), ...(scope ? { scope } : {}),
    })
      .then((result) => {
        if (!live) return;
        setData(result);
        setTicked(Object.fromEntries(result.candidates.filter((c) => c.amount > 0).map((c) => [c.transactionId, c.amount.toFixed(2)])));
      })
      .catch(notice)
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [transactionId, order, dateFrom, dateTo, scope, call]);
  const links = Object.entries(ticked).map(([id, v]) => ({ transactionId: id, amount: round2(Number(v) || 0) })).filter((l) => l.amount > 0);
  const total = linksTotal(links);
  const available = data?.available ?? 0;
  const over = total > available + EPS;
  return (
    <View style={{ gap: 8 }}>
      <Segmented values={MATCH_ORDERS.map((o) => o.value)} labels={Object.fromEntries(MATCH_ORDERS.map((o) => [o.value, o.label]))}
        value={order} onChange={(v) => setOrder(v as MatchOrder)} />
      {order === "date_range" && (
        <View style={[styles.row, { gap: 8 }]}>
          <View style={{ flex: 1 }}><DateField label="From" value={dateFrom} onChange={setDateFrom} /></View>
          <View style={{ flex: 1 }}><DateField label="To" value={dateTo} onChange={setDateTo} /></View>
        </View>
      )}
      {!!data?.namedCount && (
        <Button compact ghost title={data.scope === "named" ? "Show all owed items" : `Only items naming them (${data.namedCount})`}
          onPress={() => setScope(data.scope === "named" ? "all" : "named")} />
      )}
      {loading && !data && <Txt muted>Matching…</Txt>}
      {data && !data.candidates.length && <Txt muted>Nothing owed before this payment.</Txt>}
      {data?.candidates.map((c) => {
        const on = c.transactionId in ticked;
        return (
          <View key={c.transactionId} style={{ gap: 4 }}>
            <Checkbox checked={on} label={`${c.label || c.description} · ${fmtDate(c.date)} · ${money(c.outstanding)} owed`}
              onChange={() => setTicked((old) => {
                const next = { ...old };
                if (on) delete next[c.transactionId];
                else next[c.transactionId] = (round2(Math.min(c.outstanding, Math.max(available - total, 0))) || c.outstanding).toFixed(2);
                return next;
              })} />
            {on && <Input value={ticked[c.transactionId]} keyboardType="decimal-pad" accessibilityLabel={`Amount for ${c.label || c.description}`}
              onChangeText={(v: string) => setTicked((old) => ({ ...old, [c.transactionId]: v }))} />}
          </View>
        );
      })}
      {data && <Txt tone={over ? "red" : undefined}>Ticked {money(total)} of {money(available)}{over ? " · more than the payment" : total < available - EPS ? ` · ${money(available - total)} left` : ""}</Txt>}
      <View style={styles.between}>
        <Button compact title="Link ticked items" loading={busy} disabled={!links.length || over} onPress={() => choose(links, available)} />
        <Button compact ghost title="Close" onPress={onClose} />
      </View>
      {sheet}
    </View>
  );
}

export function SpentForOthers({ summary }: { summary?: ReimbursableSummary | null }) {
  if (!summary?.spentFor) return null;
  return <Card><Txt bold>Spent for others · {money(summary.spentFor)}</Txt>
    <Txt>{money(summary.repaid)} repaid · {money(summary.outstanding)} outstanding</Txt></Card>;
}

export function ReimbursementsScreen({ navigation }: any) {
  const { call } = useApi();
  const data = useResource<ReimbursementOverview>("getOutstandingReimbursements");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(false);
  const [matching, setMatching] = useState<string | null>(null);
  const resolve = async (id: string, resolved: boolean, rest = false) => {
    setBusy(true);
    try {
      if (rest) await call("setReimbursementRemainder", id, null);
      else await call("resolveReimbursement", id, resolved);
      await data.reload();
    } catch (error) {
      notice(error);
    } finally {
      setBusy(false);
    }
  };
  const overview = data.data;
  return (
    <Screen refreshControl={<RefreshControl refreshing={data.loading && !!overview} onRefresh={data.reload} />}>
      <State {...data} />
      {overview && (["owed", "unused"] as const).map(side => (
        <Section key={side} title={(side === "owed" ? "Owed to me" : "Unused money in") + " · " + money(overview.totals[side])}>
          {!overview[side].length && <Txt muted>{EMPTY.reimbursements}</Txt>}
          {overview[side].map(row => (
            <Card key={row.id}>
              <View style={styles.between}>
                <Txt bold style={{ flex: 1 }} onPress={() => navigation.navigate("Transaction", { id: row.id })}>{row.label || row.description}</Txt>
                <Txt figure size={17}>{money(row.outstanding)}</Txt>
              </View>
              <Txt muted>{fmtDate(row.date)} {"note" in row && row.note}</Txt>
              {row.links.map(link => <Txt key={link.transactionId} muted>Linked: {link.label || link.description} · {money(link.amount)}</Txt>)}
              {"suggestion" in row && row.suggestion && matching !== row.id && (
                <Txt tone="purple">{proposalSummary(linksTotal(row.suggestion.links), row.suggestion.links.length, money)} · {MATCH_LABELS[row.suggestion.match]}</Txt>
              )}
              {matching === row.id && (
                <RepaymentMatchPanel transactionId={row.id} onClose={() => setMatching(null)}
                  onDone={async () => { setMatching(null); await data.reload(); }} />
              )}
              {side === "unused" && matching !== row.id && <Button compact secondary title="Match…" onPress={() => setMatching(row.id)} />}
              <View style={styles.between}>
                <Button compact secondary title={side === "owed" ? "Reimbursed by…" : "Link expenses…"}
                  onPress={() => navigation.navigate("LinkPicker", {
                    subject: { transactionId: row.id }, title: row.label || row.description,
                    mode: side === "owed" ? "reimbursements" : "expenses",
                  })} />
                <Button compact title={side === "unused" && row.links.length ? "Mark the rest resolved" : "Mark resolved"} disabled={busy} onPress={() => void resolve(row.id, true)} />
              </View>
            </Card>
          ))}
        </Section>
      ))}
      {!!overview?.resolved.length && <Button secondary title={"Resolved manually (" + overview.resolved.length + ")"} onPress={() => setHistory(!history)} />}
      {history && overview?.resolved.map(row => (
        <Card key={row.id + (row.kind ?? "")}>
          <Txt>{fmtDate(row.date)} · {row.label || row.description} · {money(row.amount)}
            {row.kind === "rest" && row.restCategory ? ` · the rest (${money(row.outstanding ?? 0)}) is ${row.restCategory.name}` : ""}</Txt>
          <Button compact title="Undo" disabled={busy} onPress={() => void resolve(row.id, false, row.kind === "rest")} />
        </Card>
      ))}
    </Screen>
  );
}
