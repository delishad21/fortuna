import React, { useEffect, useState } from "react";
import { RefreshControl, View } from "react-native";
import { useApi, useResource } from "./api";
import { Button, Card, fmtDate, Input, money, notice, Screen, Section, Sheet, State, styles, toast, Txt } from "./ui";
import {
  flagFromRow, reimbursementInput, type ReimbursableFlag, type ReimbursableSummary,
  type ReimbursementOverview, type RepaymentProposal,
} from "../../frontend/shared/reimbursables";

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

export function RepaymentProposalCard({ proposal, onConfirmed }: { proposal: RepaymentProposal; onConfirmed: () => Promise<void> }) {
  const { call } = useApi();
  const [saving, setSaving] = useState(false);
  const confirm = async () => {
    setSaving(true);
    try {
      const links = proposal.links.map(({ transactionId, amount }) => ({ transactionId, amount }));
      const result = await call("confirmRepaymentLinks", proposal.transactionId, links);
      if (result.warnings.length) toast(result.warnings.join(" "));
      await onConfirmed();
    } catch (error) {
      notice(error);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card>
      <Txt bold>Suggested reimbursement</Txt>
      {proposal.links.map(link => <Txt key={link.transactionId}>{link.label || link.description} · {money(link.amount)}</Txt>)}
      <Button title="Link and mark reviewed" loading={saving} onPress={() => void confirm()} />
    </Card>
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
  const resolve = async (id: string, resolved: boolean) => {
    setBusy(true);
    try {
      await call("resolveReimbursement", id, resolved);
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
          {!overview[side].length && <Txt muted>Nothing outstanding</Txt>}
          {overview[side].map(row => (
            <Card key={row.id}>
              <View style={styles.between}>
                <Txt bold style={{ flex: 1 }} onPress={() => navigation.navigate("Transaction", { id: row.id })}>{row.label || row.description}</Txt>
                <Txt bold mono>{money(row.outstanding)}</Txt>
              </View>
              <Txt muted>{fmtDate(row.date)} {"note" in row && row.note}</Txt>
              {row.links.map(link => <Txt key={link.transactionId} muted>Linked: {link.label || link.description} · {money(link.amount)}</Txt>)}
              <View style={styles.between}>
                <Button compact secondary title={side === "owed" ? "Reimbursed by…" : "Link expenses…"}
                  onPress={() => navigation.navigate("LinkPicker", {
                    subject: { transactionId: row.id }, title: row.label || row.description,
                    mode: side === "owed" ? "reimbursements" : "expenses",
                  })} />
                <Button compact title="Mark resolved" disabled={busy} onPress={() => void resolve(row.id, true)} />
              </View>
            </Card>
          ))}
        </Section>
      ))}
      {!!overview?.resolved.length && <Button secondary title={"Resolved manually (" + overview.resolved.length + ")"} onPress={() => setHistory(!history)} />}
      {history && overview?.resolved.map(row => (
        <Card key={row.id}>
          <Txt>{fmtDate(row.date)} · {row.label || row.description} · {money(row.amount)}</Txt>
          <Button compact title="Undo" disabled={busy} onPress={() => void resolve(row.id, false)} />
        </Card>
      ))}
    </Screen>
  );
}
