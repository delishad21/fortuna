import React, { useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, Share, View } from "react-native";
import { EntryCard, entryOfItem, useEntryChoices } from "./entry";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useApi, useResource } from "./api";
import {
  Banner,
  Button,
  Card,
  Checkbox,
  Chips,
  confirm,
  Empty,
  fmtDate,
  fmtMonth,
  Group,
  Input,
  KeyValue,
  ListItem,
  money,
  notice,
  Pill,
  plural,
  Progress,
  Screen,
  Section,
  Segmented,
  Sheet,
  Stat,
  StatGrid,
  State,
  styles,
  toast,
  Txt,
  useTheme,
} from "./ui";
import {
  MATCH_LABELS,
  describeRepaymentMatch,
  describeShare,
  flagFromRow,
  isShareError,
  owedFor,
  shareFields,
  shareFromFields,
  shareInput,
  shareOf,
  type BackfillItem,
  type BackfillProposal,
  type OutstandingReimbursements,
  type PersonBalance,
  type ReimbursableFlag,
  type ReimbursableSummary,
  type RepaymentCandidate,
  type RepaymentCandidates,
  type RepaymentProposal,
  type RepaymentRow,
  type RepaymentProposalWithRepayment,
  type ShareMode,
} from "../../frontend/shared/reimbursables";

/**
 * Reimbursable spending on the phone: money out paid for someone who pays it
 * back. It keeps its category; the flag names the person and what they owe.
 */

const SHARE_LABELS: Record<ShareMode, string> = { full: "In full", half: "Half", amount: "Amount", percent: "Share %" };
const NEW = "__new__";

function ShareInput({ mode, value, onMode, onValue }: { mode: ShareMode; value: string; onMode: (m: ShareMode) => void; onValue: (v: string) => void }) {
  return (
    <View style={{ gap: 10 }}>
      <Segmented values={["full", "half", "amount", "percent"]} labels={SHARE_LABELS} value={mode} onChange={(v) => onMode(v as ShareMode)} />
      {(mode === "amount" || mode === "percent") && (
        <Input
          label={mode === "amount" ? "Amount they owe" : "Their share in %"}
          value={value}
          onChangeText={onValue}
          keyboardType="decimal-pad"
          placeholder={mode === "amount" ? "0.00" : "50"}
        />
      )}
    </View>
  );
}

/** Who one or more transactions were paid for and what they owe. Saves on Save. */
export function ReimbursableSheet({
  visible,
  ids,
  current,
  amountOut,
  onClose,
  onSaved,
}: {
  visible: boolean;
  ids: string[];
  current?: ReimbursableFlag | null;
  amountOut?: number;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { call } = useApi();
  const people = useResource<{ people: PersonBalance[] }>(visible ? "getReimbursementPeople" : "");
  const list = (people.data?.people || []).map((p) => p.person);
  const [person, setPerson] = useState("");
  const [name, setName] = useState("");
  const [mode, setMode] = useState<ShareMode>("full");
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!visible) return;
    const fields = shareFields(current?.share);
    setMode(fields.mode);
    setValue(fields.value);
    setNote(current?.note || "");
    setName("");
    setPerson(current?.personId || "");
  }, [visible, current]);
  useEffect(() => {
    if (visible && !person && people.data) setPerson(list[0]?.id || NEW);
  }, [visible, person, people.data]);
  const share = shareFromFields(mode, value);
  const owed = amountOut && !isShareError(share) ? owedFor(amountOut, shareOf(share)) : null;
  const save = async () => {
    if (isShareError(share)) return notice(new Error(share.error));
    const creating = person === NEW;
    const who = creating ? name.trim() : person;
    if (!who) return notice(new Error("Choose who it was for, or add them"));
    setSaving(true);
    try {
      const result: any = await call("setTransactionsReimbursable", { ids, person: who, createPerson: creating, share, note: note.trim() || null });
      toast(result.skipped?.length ? `Marked · ${plural(result.skipped.length, "row")} skipped` : `Marked reimbursable · ${money(result.owed)} owed`);
      onClose();
      await onSaved();
    } catch (error) {
      notice(error);
    } finally {
      setSaving(false);
    }
  };
  const clear = async () => {
    setSaving(true);
    try {
      await call("clearTransactionsReimbursable", ids);
      toast("Unmarked");
      onClose();
      await onSaved();
    } catch (error) {
      notice(error);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Paid for someone"
      subtitle={ids.length > 1 ? `${plural(ids.length, "transaction")} · money in and transfers are skipped` : "It keeps its category"}
      footer={
        <View style={{ flexDirection: "row", gap: 8 }}>
          {!!current && (
            <View style={{ flex: 1 }}>
              <Button title="Unmark" secondary danger disabled={saving} onPress={() => void clear()} />
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Button title={current ? "Save" : "Mark reimbursable"} loading={saving} onPress={() => void save()} />
          </View>
        </View>
      }
    >
      <View style={{ gap: 8 }}>
        <Txt muted size={13} bold>
          Paid for
        </Txt>
        <Chips
          values={[...list.filter((p) => !p.archived || p.id === person).map((p) => p.id), NEW]}
          labels={{ ...Object.fromEntries(list.map((p) => [p.id, p.name])), [NEW]: "Add someone" }}
          value={person}
          onChange={setPerson}
        />
        {person === NEW && <Input value={name} onChangeText={setName} placeholder="Name, e.g. Madeline" autoCapitalize="words" />}
      </View>
      <View style={{ gap: 8 }}>
        <Txt muted size={13} bold>
          They owe
        </Txt>
        <ShareInput mode={mode} value={value} onMode={setMode} onValue={setValue} />
        {owed !== null && (
          <Txt muted size={12}>
            {money(owed)} owed
          </Txt>
        )}
      </View>
      <Input label="Note" value={note} onChangeText={setNote} placeholder="Optional" />
    </Sheet>
  );
}

/** The flag in a transaction's details, for money out. */
export function ReimbursableSection({ transaction, onChanged }: { transaction: any; onChanged: () => void | Promise<void> }) {
  const [open, setOpen] = useState(false);
  const flag = flagFromRow(transaction);
  return (
    <Section title="Reimbursable">
      <Card style={{ gap: 10 }}>
        {flag ? (
          <>
            <KeyValue label="Paid for" value={flag.person || "Someone"} />
            <KeyValue label="They owe" mono value={`${money(flag.owed, transaction.currency)} · ${describeShare(flag.share)}`} />
            {!!flag.note && <KeyValue label="Note" value={flag.note} />}
          </>
        ) : (
          <Txt muted size={13}>
            Paid for someone who pays you back? Mark it; it keeps its category.
          </Txt>
        )}
        <Button
          title={flag ? "Edit" : "Mark reimbursable"}
          compact
          secondary
          icon="cash-outline"
          style={{ alignSelf: "flex-start" }}
          onPress={() => setOpen(true)}
        />
      </Card>
      <ReimbursableSheet
        visible={open}
        ids={[transaction.id]}
        current={flag}
        amountOut={Number(transaction.amountOut || 0)}
        onClose={() => setOpen(false)}
        onSaved={onChanged}
      />
    </Section>
  );
}

type PickedItem = { transactionId: string; date: string; name: string; amount: number; room: number; marksOwed: boolean };
type PickerTarget = { repayment: { id: string; date: string; name: string; amountIn: number }; person: { id: string; name: string }; initial: PickedItem[] };

/** The picker for a repayment that is already linked (or has nothing linked), starting from its links or the automatic guess. */
const targetOfRow = (row: RepaymentRow): PickerTarget => ({
  repayment: { id: row.repayment.id, date: row.repayment.date, name: row.repayment.label || row.repayment.description, amountIn: row.repayment.amountIn },
  person: row.person as { id: string; name: string },
  initial: (row.links.length ? row.links.map((link) => ({ ...link, room: link.owed })) : (row.proposal?.links ?? []).map((link) => ({ ...link, room: link.outstanding }))).map((link) => ({
    transactionId: link.transactionId,
    date: link.date,
    name: link.label || link.description,
    amount: link.amount,
    room: link.room,
    marksOwed: false,
  })),
});

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * "What was this for?": choose the expenses a repayment paid back and how much
 * went to each. Lists the person's owed items; a search finds any expense by
 * merchant, date or amount, including one not yet marked as owed (saving marks
 * it owed by the person for the amount applied).
 */
export function RepaymentSheet({ target, onClose, onSaved }: { target: PickerTarget | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { call } = useApi();
  const { colors } = useTheme();
  const [picked, setPicked] = useState<Record<string, PickedItem>>({});
  const [text, setText] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [results, setResults] = useState<RepaymentCandidates | null>(null);
  const [saving, setSaving] = useState(false);
  const targetId = target?.repayment.id;
  useEffect(() => {
    if (!target) return;
    setPicked(Object.fromEntries(target.initial.map((item) => [item.transactionId, item])));
    setText(Object.fromEntries(target.initial.map((item) => [item.transactionId, item.amount.toFixed(2)])));
    setSearch("");
    setFrom("");
    setTo("");
    setResults(null);
  }, [targetId]);
  useEffect(() => {
    if (!target) return;
    let current = true;
    const timer = setTimeout(() => {
      call("getRepaymentCandidates", {
        transactionId: target.repayment.id,
        person: target.person.id,
        query: search.trim(),
        dateFrom: DAY.test(from) ? from : "",
        dateTo: DAY.test(to) ? to : "",
      })
        .then((result: any) => current && setResults(result))
        .catch((error: unknown) => current && notice(error));
    }, search ? 250 : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [targetId, search, from, to]);
  if (!target) return <Sheet visible={false} onClose={onClose}>{null}</Sheet>;
  const { repayment, person } = target;
  const items = Object.values(picked);
  const amountOf = (id: string) => {
    const value = Number(text[id]);
    return Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
  };
  const total = items.reduce((sum, item) => sum + amountOf(item.transactionId), 0);
  const left = repayment.amountIn - total;
  const problem = (() => {
    if (!items.length) return "Pick what this payment was for";
    for (const item of items) {
      const amount = amountOf(item.transactionId);
      if (!(amount > 0)) return `Enter an amount for ${item.name}`;
      if (amount > item.room + SETTLED) return `${item.name} can take at most ${money(item.room)}`;
    }
    if (Math.round(total * 100) > Math.round(repayment.amountIn * 100)) return `That is ${money(total - repayment.amountIn)} more than the payment`;
    return null;
  })();
  const toggle = (candidate: RepaymentCandidate) => {
    if (candidate.blocked) return;
    if (picked[candidate.id]) {
      setPicked(({ [candidate.id]: _removed, ...rest }) => rest);
      return;
    }
    const amount = Math.max(Math.min(candidate.room, repayment.amountIn - total), 0) || Math.min(candidate.room, repayment.amountIn);
    setPicked((current) => ({
      ...current,
      [candidate.id]: { transactionId: candidate.id, date: candidate.date, name: candidate.label || candidate.description, amount, room: candidate.room, marksOwed: !candidate.owedBy },
    }));
    setText((current) => ({ ...current, [candidate.id]: amount.toFixed(2) }));
  };
  const save = async () => {
    setSaving(true);
    try {
      const result: any = await call(
        "allocateRepayment",
        repayment.id,
        person.id,
        items.map((item) => ({ transactionId: item.transactionId, amount: amountOf(item.transactionId) })),
      );
      toast(result.marked ? `Saved · ${plural(result.marked, "item")} marked owed by ${person.name}` : "Saved");
      onClose();
      await onSaved();
    } catch (error) {
      notice(error);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Sheet
      visible
      onClose={onClose}
      title="What was this for?"
      subtitle={`${money(repayment.amountIn)} from ${person.name}${repayment.date ? ` · ${fmtDate(repayment.date, false)}` : ""} · ${repayment.name}`}
      footer={
        <View style={{ gap: 8 }}>
          <Txt muted size={12}>
            Applied {money(total)} of {money(repayment.amountIn)}
            {left > SETTLED ? ` · ${money(left)} not linked` : ""}
            {problem && items.length ? ` · ${problem}` : ""}
          </Txt>
          <Button title="Save" loading={saving} disabled={!!problem} onPress={() => void save()} />
        </View>
      }
    >
      <View style={{ gap: 8 }}>
        <Txt muted size={13} bold>
          {items.length ? `Chosen (${items.length})` : "Nothing chosen yet"}
        </Txt>
        {items.map((item) => (
          <View key={item.transactionId} style={[styles.row, { gap: 10, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.line }]}>
            <View style={{ flex: 1 }}>
              <Txt size={13} bold numberOfLines={1}>
                {item.name}
              </Txt>
              <Txt muted size={11}>
                {fmtDate(item.date, false)} · up to {money(item.room)}
                {item.marksOwed ? ` · will be marked owed by ${person.name}` : ""}
              </Txt>
            </View>
            <View style={{ width: 90 }}>
              <Input value={text[item.transactionId] ?? ""} onChangeText={(value: string) => setText((current) => ({ ...current, [item.transactionId]: value }))} keyboardType="decimal-pad" />
            </View>
            <Pressable accessibilityLabel={`Remove ${item.name}`} onPress={() => setPicked(({ [item.transactionId]: _removed, ...rest }) => rest)}>
              <Ionicons name="close" size={20} color={colors.faint} />
            </Pressable>
          </View>
        ))}
      </View>
      <View style={{ gap: 8 }}>
        <Txt muted size={13} bold>
          {results?.searched ? "Search results" : `${person.name}'s owed items`}
        </Txt>
        <Input value={search} onChangeText={setSearch} placeholder="Search any expense: merchant, amount (28)" autoCapitalize="none" />
        <View style={[styles.row, { gap: 8 }]}>
          <View style={{ flex: 1 }}>
            <Input value={from} onChangeText={setFrom} placeholder="From YYYY-MM-DD" autoCapitalize="none" />
          </View>
          <View style={{ flex: 1 }}>
            <Input value={to} onChangeText={setTo} placeholder="To YYYY-MM-DD" autoCapitalize="none" />
          </View>
        </View>
        {!results ? (
          <Txt muted size={13}>
            Loading…
          </Txt>
        ) : !results.candidates.length ? (
          <Txt muted size={13}>
            {results.searched ? "No expense matches." : `${person.name} has no owed items. Search for the expense instead.`}
          </Txt>
        ) : (
          results.candidates.map((candidate) => (
            <Pressable key={candidate.id} accessibilityRole="checkbox" accessibilityState={{ checked: !!picked[candidate.id], disabled: !!candidate.blocked }} disabled={!!candidate.blocked} onPress={() => toggle(candidate)} style={[styles.row, { gap: 10, paddingVertical: 6, opacity: candidate.blocked ? 0.5 : 1 }]}>
              <Ionicons name={picked[candidate.id] ? "checkbox" : "square-outline"} size={22} color={picked[candidate.id] ? colors.purple : colors.faint} />
              <View style={{ flex: 1 }}>
                <Txt size={13} numberOfLines={1}>
                  {candidate.label || candidate.description}
                </Txt>
                <Txt muted size={11}>
                  {fmtDate(candidate.date, false)} · {candidate.blocked ?? (candidate.owedBy ? `${person.name} owes ${money(candidate.owed)}` : "Not marked as owed yet")}
                </Txt>
              </View>
              <Txt mono size={13}>
                {money(candidate.amountOut)}
              </Txt>
            </Pressable>
          ))
        )}
      </View>
    </Sheet>
  );
}

/** What they paid you: each repayment, what it paid back, and how to change or undo that. */
function RepaymentsReceived({ name, repayments, onPick, onChanged }: { name: string; repayments: RepaymentRow[]; onPick: (row: RepaymentRow) => void; onChanged: () => void | Promise<void> }) {
  const { call } = useApi();
  return (
    <Section title={`Payments from ${name}`}>
      {repayments.map((row) => {
        const linked = row.links.length > 0;
        return (
          <Card key={row.repayment.id} style={{ gap: 8 }}>
            <View style={[styles.between, { gap: 10 }]}>
              <View style={{ flex: 1 }}>
                <Txt bold size={14} numberOfLines={1}>
                  {row.repayment.label || row.repayment.description}
                </Txt>
                <Txt muted size={12}>
                  {fmtDate(row.repayment.date)} · {describeRepaymentMatch(row)}
                  {linked && row.links.length > 1 ? `: ${row.links.slice(0, 2).map((link) => link.label || link.description).join(", ")}${row.links.length > 2 ? ` and ${row.links.length - 2} more` : ""}` : ""}
                  {linked && row.unlinked > SETTLED ? ` · ${money(row.unlinked)} not linked` : ""}
                </Txt>
              </View>
              <Txt mono size={15} tone="green">
                +{money(row.repayment.amountIn)}
              </Txt>
            </View>
            <View style={[styles.row, { gap: 8 }]}>
              <Button title={linked ? "Change" : "What was this for?"} compact secondary onPress={() => onPick(row)} />
              {linked && (
                <Button
                  title="Remove allocation"
                  compact
                  ghost
                  onPress={() =>
                    confirm("Remove allocation?", `${linked && row.links.length === 1 ? "The item it paid back is" : "The items it paid back are"} owed again.`, async () => {
                      await call("unlinkRepayment", row.repayment.id);
                      toast("Allocation removed");
                      await onChanged();
                    }, "Remove")
                  }
                />
              )}
            </View>
          </Card>
        );
      })}
    </Section>
  );
}

/** Money in that looks like a repayment, with the items it would pay back and Confirm. */
export function RepaymentProposalCard({
  proposal,
  markReviewed = true,
  repayment,
  onConfirmed,
}: {
  proposal: RepaymentProposal;
  markReviewed?: boolean;
  /** The money in, when the card isn't already shown under it. */
  repayment?: { date: string; description: string; label: string | null; amountIn: number };
  onConfirmed: () => void | Promise<void>;
}) {
  const { call } = useApi();
  const { colors } = useTheme();
  const [saving, setSaving] = useState(false);
  const [changing, setChanging] = useState(false);
  const total = proposal.links.reduce((sum, link) => sum + link.amount, 0);
  const notes = [
    proposal.remainingOnItems > 0.005 ? `${money(proposal.remainingOnItems)} stays outstanding on these items` : null,
    proposal.unallocated > 0.005 ? `${money(proposal.unallocated)} of the payment isn't linked` : null,
    proposal.marksReimbursement ? "Will be marked a Reimbursement" : null,
  ].filter(Boolean);
  return (
    <View style={{ borderRadius: 8, borderWidth: 1, borderColor: colors.purple, backgroundColor: colors.tint, overflow: "hidden" }}>
      {repayment && (
        <View style={[styles.row, { padding: 12, gap: 10, borderBottomWidth: 1, borderBottomColor: colors.line }]}>
          <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: colors.greenTint, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="arrow-down" size={16} color={colors.green} />
          </View>
          <View style={{ flex: 1 }}>
            <Txt bold size={14} numberOfLines={1}>
              {repayment.label || repayment.description}
            </Txt>
            <Txt muted size={12}>
              {fmtDate(repayment.date)}
            </Txt>
          </View>
          <Txt mono size={16} tone="green">
            +{money(repayment.amountIn)}
          </Txt>
        </View>
      )}
      <View style={{ padding: 12, gap: 10 }}>
        <View style={{ gap: 4 }}>
          <Txt size={14}>
            Pays back <Txt bold size={14}>{money(total)}</Txt> for <Txt bold size={14}>{proposal.person.name}</Txt>
          </Txt>
          <Pill label={MATCH_LABELS[proposal.match]} tone="purple" />
          <View style={[styles.row, { gap: 8, flexWrap: "wrap" }]}>
            <Txt muted size={12}>
              Matched automatically to {plural(proposal.links.length, "item")}.
            </Txt>
            <Pressable accessibilityRole="button" onPress={() => setChanging(true)}>
              <Txt size={12} bold tone="purple">
                Change
              </Txt>
            </Pressable>
          </View>
        </View>
        {proposal.links.map((link) => {
          const partial = link.amount < link.outstanding - 0.005;
          return (
            <View key={link.transactionId} style={{ gap: 4 }}>
              <View style={styles.between}>
                <Txt size={13} numberOfLines={1} style={{ flex: 1 }}>
                  {link.label || link.description}
                  <Txt muted size={12}> · {fmtDate(link.date, false)}</Txt>
                </Txt>
                <Txt mono size={13}>
                  {money(link.amount)}
                </Txt>
              </View>
              <Progress value={link.outstanding > 0 ? link.amount / link.outstanding : 1} height={5} />
              <Txt muted size={11}>
                {partial ? `Part of ${money(link.outstanding)} owed` : "Clears this item"}
              </Txt>
            </View>
          );
        })}
        {!!notes.length && (
          <Txt muted size={12}>
            {notes.join(" · ")}
          </Txt>
        )}
        <Button title="What was this for?" compact secondary onPress={() => setChanging(true)} />
        <Button
          title="Confirm"
          compact
          loading={saving}
          onPress={async () => {
            setSaving(true);
            try {
              await call(
                "confirmRepaymentLinks",
                proposal.transactionId,
                proposal.links.map((link) => ({ transactionId: link.transactionId, amount: link.amount })),
                markReviewed,
              );
              toast(`Linked ${money(total)} for ${proposal.person.name}`);
              await onConfirmed();
            } catch (error) {
              notice(error);
            } finally {
              setSaving(false);
            }
          }}
        />
      </View>
      <RepaymentSheet
        target={
          changing
            ? {
                repayment: {
                  id: proposal.transactionId,
                  date: repayment?.date ?? "",
                  name: repayment ? repayment.label || repayment.description : `Payment from ${proposal.person.name}`,
                  amountIn: repayment?.amountIn ?? proposal.available,
                },
                person: proposal.person,
                initial: proposal.links.map((link) => ({ transactionId: link.transactionId, date: link.date, name: link.label || link.description, amount: link.amount, room: link.outstanding, marksOwed: false })),
              }
            : null
        }
        onClose={() => setChanging(false)}
        onSaved={onConfirmed}
      />
    </View>
  );
}

function Avatar({ name, active = true }: { name: string; active?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: active ? colors.tint : colors.sunken, alignItems: "center", justifyContent: "center" }}>
      <Txt bold size={16} style={{ color: colors.purple }}>
        {name.slice(0, 1).toUpperCase()}
      </Txt>
    </View>
  );
}

/** Analytics: what was spent for others in the period, apart from (or inside) the totals. */
export function SpentForOthers({ summary }: { summary?: ReimbursableSummary | null }) {
  if (!summary || !(summary.spentFor > 0)) return null;
  return (
    <Section title="Spent for others" hint={summary.countsAsOwn ? "Counted in your spending until repaid." : "Not in your spending above."}>
      <Group>
        {summary.people.map((person) => (
          <ListItem
            key={person.personId}
            icon="cash-outline"
            title={`Spent for ${person.name}`}
            subtitle={`Repaid ${money(person.repaid)}${person.outstanding > 0.005 ? ` · ${money(person.outstanding)} outstanding` : ""}`}
            value={money(person.spentFor)}
          />
        ))}
      </Group>
    </Section>
  );
}

const SETTLED = 0.005;
const daysSince = (date: string) => Math.max(0, Math.floor((Date.now() - new Date(`${date}T00:00:00`).getTime()) / 86_400_000));
const openOf = (balance: PersonBalance) => (balance.items || []).filter((item) => item.outstanding > SETTLED);
const oldestOpen = (balance: PersonBalance) => openOf(balance).map((item) => item.date).sort()[0] || null;

/** A message to send someone who owes: what, how much, and the total. */
export const reminderText = (balance: PersonBalance) =>
  `Hi ${balance.person.name}, a reminder of what you owe me (${money(balance.outstanding)}):\n${openOf(balance)
    .map((item) => `- ${fmtDate(item.date, false)}  ${item.label || item.description}: ${money(item.outstanding)}`)
    .join("\n")}\nThanks!`;

const sendReminder = (balance: PersonBalance) => void Share.share({ message: reminderText(balance) }).catch(notice);

/**
 * Who owes you, in the order you would chase them. A repayment that waits for
 * your confirmation comes first; each person opens into their items.
 */
export function ReimbursementsScreen({ navigation }: any) {
  const { call } = useApi();
  const { colors } = useTheme();
  const data = useResource<OutstandingReimbursements>("getOutstandingReimbursements", { items: "all" });
  const proposals = useResource<{ proposals: RepaymentProposalWithRepayment[] }>("getRepaymentProposals", {});
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const reload = async () => {
    await Promise.all([data.reload(), proposals.reload()]);
  };
  const add = async () => {
    if (!name.trim()) return;
    try {
      const result: any = await call("createReimbursementPerson", name.trim());
      setName("");
      await data.reload();
      navigation.navigate("ReimbursementPerson", { id: result.person.id, name: result.person.name });
    } catch (error) {
      notice(error);
    }
  };
  const people = [...(data.data?.people || [])].sort((a, b) => {
    const owingA = a.outstanding > SETTLED;
    const owingB = b.outstanding > SETTLED;
    if (owingA !== owingB) return owingA ? -1 : 1;
    if (!owingA) return a.person.name.localeCompare(b.person.name);
    return (oldestOpen(a) || "9").localeCompare(oldestOpen(b) || "9");
  });
  const waiting = proposals.data?.proposals || [];
  const addForm = (
    <View style={{ gap: 8 }}>
      <Input value={name} onChangeText={setName} placeholder="Name, e.g. Madeline" autoCapitalize="words" onSubmitEditing={() => void add()} />
      <Button title="Add" compact disabled={!name.trim()} onPress={() => void add()} />
    </View>
  );
  return (
    <Screen refreshControl={<RefreshControl refreshing={data.loading && !!data.data} onRefresh={reload} />}>
      <State {...data} />
      {data.data && !people.length && (
        <Card style={{ alignItems: "center", gap: 14, paddingVertical: 28 }}>
          <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: colors.tint, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="cash-outline" size={28} color={colors.purple} />
          </View>
          <Txt bold size={18} style={{ textAlign: "center" }}>
            Nobody owes you yet
          </Txt>
          <Txt muted size={14} style={{ textAlign: "center" }}>
            Add the people you pay for. Then mark an item reimbursable from any transaction, or let Fortuna find the past ones.
          </Txt>
          <View style={{ alignSelf: "stretch" }}>{addForm}</View>
          <Button title="Find past items" compact ghost onPress={() => navigation.navigate("ReimbursableBackfill", { person: "" })} />
        </Card>
      )}
      {data.data && !!people.length && (
        <>
          <Card style={{ gap: 4 }}>
            <Txt muted size={13}>
              People owe you
            </Txt>
            <Txt bold size={34} tone={data.data.outstanding > SETTLED ? undefined : "green"} style={{ lineHeight: 42 }}>
              {money(data.data.outstanding)}
            </Txt>
            <Txt muted size={13}>
              {data.data.outstanding > SETTLED ? `across ${people.filter((p) => p.outstanding > SETTLED).length} of ${plural(people.length, "person", "people")}` : "You're all paid up"}
            </Txt>
          </Card>
          {!!waiting.length && (
            <Section title={`Confirm repayments (${waiting.length})`}>
              <Txt muted size={13}>
                Money came in that looks like a repayment. Confirm it to mark those items paid back.
              </Txt>
              {waiting.map((proposal) => (
                <RepaymentProposalCard
                  key={proposal.transactionId}
                  proposal={proposal}
                  repayment={proposal.repayment}
                  markReviewed={proposal.repayment.reviewStatus === "to_review"}
                  onConfirmed={reload}
                />
              ))}
            </Section>
          )}
          <Section title="Who owes you">
            {people.map((entry) => {
              const owing = entry.outstanding > SETTLED;
              const oldest = oldestOpen(entry);
              return (
                <Card
                  key={entry.person.id}
                  accessibilityLabel={entry.person.name}
                  onPress={() => navigation.navigate("ReimbursementPerson", { id: entry.person.id, name: entry.person.name })}
                  style={{ gap: 10 }}
                >
                  <View style={[styles.row, { gap: 12 }]}>
                    <Avatar name={entry.person.name} active={owing} />
                    <View style={{ flex: 1 }}>
                      <Txt bold size={16} numberOfLines={1}>
                        {entry.person.name}
                      </Txt>
                      <Txt muted size={12}>
                        {owing
                          ? `${plural(entry.openItems, "item")}${oldest ? ` · oldest ${daysSince(oldest) === 0 ? "today" : `${daysSince(oldest)} days ago`}` : ""}`
                          : `Paid up · ${plural(entry.itemCount, "item")} paid back`}
                      </Txt>
                    </View>
                    <Txt bold size={18} tone={owing ? undefined : "green"}>
                      {owing ? money(entry.outstanding) : "Paid up"}
                    </Txt>
                    <Ionicons name="chevron-forward" size={18} color={colors.faint} />
                  </View>
                  {owing && <Button title="Send reminder" compact icon="paper-plane-outline" onPress={() => sendReminder(entry)} />}
                </Card>
              );
            })}
          </Section>
          <Button title="Find past items" compact secondary icon="time-outline" onPress={() => navigation.navigate("ReimbursableBackfill", { person: people[0]?.person.name || "" })} />
          <Button title={adding ? "Cancel" : "Add a person"} compact ghost icon={adding ? undefined : "add"} onPress={() => setAdding(!adding)} />
          {adding && addForm}
        </>
      )}
    </Screen>
  );
}

type PersonTab = "owed" | "paid" | "all";

/** One person: their items in the import review's row (fix a category, amount or date right there), what is paid back, and their names. */
export function ReimbursementPersonScreen({ navigation, route }: any) {
  const { call } = useApi();
  const { colors } = useTheme();
  const id = route.params.id;
  const [tab, setTab] = useState<PersonTab>("owed");
  const [showNames, setShowNames] = useState(false);
  const [changing, setChanging] = useState<any>(null);
  const data = useResource<OutstandingReimbursements>("getOutstandingReimbursements", { person: id, items: "all" });
  const proposals = useResource<{ proposals: RepaymentProposalWithRepayment[] }>("getRepaymentProposals", { person: id });
  const received = useResource<{ repayments: RepaymentRow[] }>("getRepayments", { person: id });
  const [picking, setPicking] = useState<PickerTarget | null>(null);
  const { categories, accounts } = useEntryChoices();
  const balance = data.data?.people[0];
  const [name, setName] = useState("");
  const [aliases, setAliases] = useState("");
  useEffect(() => {
    if (!balance) return;
    setName(balance.person.name);
    setAliases(balance.person.aliases.join(", "));
  }, [balance?.person.id, balance?.person.name, balance?.person.aliases.join(",")]);
  const reload = async () => {
    await Promise.all([data.reload(), proposals.reload(), received.reload()]);
  };
  if (!balance)
    return (
      <Screen>
        <State {...data} />
      </Screen>
    );
  const person = balance.person;
  const owing = balance.outstanding > SETTLED;
  const items = balance.items || [];
  const counts = {
    owed: items.filter((item) => item.outstanding > SETTLED).length,
    paid: items.filter((item) => item.outstanding <= SETTLED).length,
    all: items.length,
  };
  const shown = items
    .filter((item) => (tab === "owed" ? item.outstanding > SETTLED : tab === "paid" ? item.outstanding <= SETTLED : true))
    .sort((a, b) => b.date.localeCompare(a.date));
  return (
    <Screen refreshControl={<RefreshControl refreshing={data.loading} onRefresh={reload} />}>
      <Card style={{ gap: 10 }}>
        <View style={{ gap: 2 }}>
          <Txt muted size={13}>
            {person.name} owes you
          </Txt>
          <Txt bold size={36} tone={owing ? undefined : "green"} style={{ lineHeight: 44 }}>
            {money(balance.outstanding)}
          </Txt>
          <Txt muted size={13}>
            {owing ? plural(balance.openItems, "item") : "Paid up"} · spent {money(balance.owed)} · paid back {money(balance.repaid)}
          </Txt>
        </View>
        {owing && <Button title="Send reminder" compact icon="paper-plane-outline" onPress={() => sendReminder(balance)} />}
      </Card>
      {proposals.error && <State {...proposals} />}
      {!!proposals.data?.proposals.length && (
        <Section title={`Confirm repayments (${proposals.data.proposals.length})`}>
          {proposals.data.proposals.map((proposal) => (
            <RepaymentProposalCard
              key={proposal.transactionId}
              proposal={proposal}
              repayment={proposal.repayment}
              markReviewed={proposal.repayment.reviewStatus === "to_review"}
              onConfirmed={reload}
            />
          ))}
        </Section>
      )}
      {!!received.data?.repayments.filter((row) => row.links.length > 0 || !row.proposal).length && (
        <RepaymentsReceived
          name={person.name}
          repayments={received.data.repayments.filter((row) => row.links.length > 0 || !row.proposal)}
          onPick={(row) => setPicking(targetOfRow(row))}
          onChanged={reload}
        />
      )}
      <RepaymentSheet target={picking} onClose={() => setPicking(null)} onSaved={reload} />
      <Section title="Items">
        <Segmented
          values={["owed", "paid", "all"]}
          labels={{ owed: `Still owed (${counts.owed})`, paid: `Paid back (${counts.paid})`, all: `All (${counts.all})` }}
          value={tab}
          onChange={(v) => setTab(v as PersonTab)}
        />
        {shown.length ? (
          shown.map((item) => {
            const done = item.outstanding <= SETTLED;
            return (
              <EntryCard
                key={item.id}
                entry={entryOfItem(item)}
                categories={categories}
                accounts={accounts}
                onSaved={reload}
                tone={done ? "green" : undefined}
                badges={
                  <>
                    <Pill tone="purple" label={`${person.name} owes ${money(item.owed)}${item.share.kind === "full" ? "" : ` (${describeShare(item.share)})`}`} />
                    {done ? (
                      <Pill tone="green" label="Paid back" />
                    ) : item.repaid > SETTLED ? (
                      <Pill tone="amber" label={`${money(item.repaid)} paid · ${money(item.outstanding)} left`} />
                    ) : (
                      <Pill label="Not paid yet" />
                    )}
                  </>
                }
              >
                {!!item.note && (
                  <Txt muted size={12}>
                    {item.note}
                  </Txt>
                )}
                {item.repayments.map((repayment) => (
                  <Txt key={repayment.transactionId} size={12} tone="green">
                    Paid {money(repayment.amount)} on {fmtDate(repayment.date, false)}
                  </Txt>
                ))}
                <View style={[styles.row, { gap: 8 }]}>
                  <Button title="Who owes it" compact secondary icon="people-outline" onPress={() => setChanging(item)} />
                  <Button
                    title="Unmark"
                    compact
                    ghost
                    onPress={() =>
                      confirm("Not reimbursable?", `${item.label || item.description} stops counting as owed.`, async () => {
                        await call("clearTransactionsReimbursable", [item.id]);
                        toast("Unmarked");
                        await reload();
                      }, "Unmark")
                    }
                  />
                </View>
              </EntryCard>
            );
          })
        ) : (
          <Card>
            <Empty
              icon="checkmark-done-outline"
              title={tab === "owed" ? `${person.name} doesn't owe you anything right now` : tab === "paid" ? "Nothing paid back yet" : `Nothing marked for ${person.name} yet`}
            />
          </Card>
        )}
      </Section>
      <ReimbursableSheet
        visible={!!changing}
        ids={changing ? [changing.id] : []}
        current={changing ? { personId: changing.personId, person: person.name, owed: changing.owed, share: changing.share, note: changing.note } : null}
        amountOut={changing ? Number(changing.amountOut || 0) : undefined}
        onClose={() => setChanging(null)}
        onSaved={async () => {
          setChanging(null);
          await reload();
        }}
      />
      <Button title={showNames ? "Hide names" : "Names " + person.name + " pays with"} compact secondary onPress={() => setShowNames(!showNames)} />
      {showNames && (
      <Section title="Names" hint="Money in naming them, or one of these other names (e.g. the full name on a PayNow transfer), is offered as their repayment.">
        <Input label="Name" value={name} onChangeText={setName} />
        <Input label="Other names" value={aliases} onChangeText={setAliases} placeholder="Separated by commas" autoCapitalize="characters" />
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Button
              title="Save"
              compact
              disabled={!name.trim()}
              onPress={async () => {
                try {
                  await call("updateReimbursementPerson", person.id, {
                    name: name.trim(),
                    aliases: aliases.split(",").map((a) => a.trim()).filter(Boolean),
                  });
                  toast("Saved");
                  await data.reload();
                } catch (error) {
                  notice(error);
                }
              }}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Button
              title={balance.itemCount ? (person.archived ? "Restore" : "Archive") : "Remove"}
              compact
              secondary
              danger={!balance.itemCount}
              onPress={() =>
                balance.itemCount
                  ? void call("updateReimbursementPerson", person.id, { archived: !person.archived })
                      .then(() => {
                        toast(person.archived ? "Restored" : "Archived; their items stay marked");
                        navigation.goBack();
                      })
                      .catch(notice)
                  : confirm(`Remove ${person.name}?`, "They have no items.", async () => {
                      await call("deleteReimbursementPerson", person.id);
                      navigation.goBack();
                    }, "Remove")
              }
            />
          </View>
        </View>
      </Section>
      )}
    </Screen>
  );
}

type Row = BackfillItem & { tick: boolean; mode: ShareMode; value: string };

const rowOwed = (row: Row) => {
  const share = shareFromFields(row.mode, row.value);
  return isShareError(share) ? null : owedFor(row.amountOut, shareOf(share));
};

/**
 * Marking a person's past items, reviewed first: suggestions with their
 * reasons, ticked or not, with editable shares. Apply writes what is ticked.
 */
export function ReimbursableBackfillScreen({ route }: any) {
  const { call } = useApi();
  const people = useResource<{ people: PersonBalance[] }>("getReimbursementPeople");
  const [name, setName] = useState(route.params?.person || "");
  const [query, setQuery] = useState(route.params?.person || "");
  const data = useResource<BackfillProposal>(query ? "getReimbursableBackfill" : "", query);
  const [rows, setRows] = useState<Row[]>([]);
  const [links, setLinks] = useState<string[]>([]);
  const [editing, setEditing] = useState<Row | null>(null);
  const [applying, setApplying] = useState(false);
  useEffect(() => {
    if (!data.data) return;
    setRows(data.data.items.map((item) => ({ ...item, tick: item.selected, ...shareFields(item.share) })));
    setLinks(data.data.links.filter((g) => g.selected).map((g) => g.repayment.id));
  }, [data.data]);
  const update = (id: string, patch: Partial<Row>) => setRows((now) => now.map((r) => (r.transactionId === id ? { ...r, ...patch } : r)));
  const totals = useMemo(() => {
    const ticked = rows.filter((r) => r.tick);
    return {
      count: ticked.length,
      owed: ticked.reduce((s, r) => s + (rowOwed(r) ?? 0), 0),
      outstanding: ticked.reduce((s, r) => s + Math.max((rowOwed(r) ?? 0) - r.repaid, 0), 0),
      invalid: ticked.some((r) => rowOwed(r) === null),
    };
  }, [rows]);
  const apply = () =>
    confirm(
      "Apply?",
      `Marks ${plural(totals.count, "item")} for ${data.data?.person.name}${links.length ? ` and links ${plural(links.length, "repayment")}` : ""}.`,
      async () => {
        if (!data.data) return;
        setApplying(true);
        try {
          const items = rows
            .filter((r) => r.tick)
            .map((r) => {
              const share = shareFromFields(r.mode, r.value);
              if (isShareError(share)) throw new Error(`${r.label || r.description}: ${share.error}`);
              return { transactionId: r.transactionId, share: shareInput(shareOf(share)) };
            });
          const groups = data.data.links
            .filter((g) => links.includes(g.repayment.id))
            .map((g) => ({ repaymentId: g.repayment.id, links: g.links.map((l) => ({ transactionId: l.transactionId, amount: l.amount })) }));
          const result: any = await call("applyReimbursableBackfill", { person: data.data.person.name, items, links: groups });
          toast(`Marked ${result.marked} · linked ${result.linked}`);
          await data.reload();
        } catch (error) {
          notice(error);
        } finally {
          setApplying(false);
        }
      },
      "Apply",
    );
  const names = (people.data?.people || []).map((p) => p.person.name);
  const proposal = data.data;
  return (
    <Screen
      footer={
        proposal && (rows.length || proposal.links.length) ? (
          <>
            <Txt bold size={14}>
              {totals.count} ticked · {money(totals.owed)} owed · {money(totals.outstanding)} outstanding
            </Txt>
            <Button title="Apply" loading={applying} disabled={totals.invalid || (!totals.count && !links.length)} onPress={apply} />
          </>
        ) : undefined
      }
    >
      <Banner tone="purple" title="Nothing changes until you press Apply." />
      {!!names.length && <Chips values={names} value={query} onChange={(v) => { setName(v); setQuery(v); }} />}
      <Input value={name} onChangeText={setName} placeholder="Name in your labels, e.g. Madeline" autoCapitalize="words" onSubmitEditing={() => setQuery(name.trim())} />
      <Button title="Find items" compact secondary disabled={!name.trim()} style={{ alignSelf: "flex-start" }} onPress={() => setQuery(name.trim())} />
      {!!query && <State {...data} />}
      {proposal && (
        <>
          {!!proposal.alreadyMarked && (
            <Txt muted size={13}>
              {plural(proposal.alreadyMarked, "item")} already marked for {proposal.person.name}.
            </Txt>
          )}
          {!rows.length && !proposal.links.length && (
            <Card>
              <Empty icon="checkmark-done-outline" title={`No unmarked items name ${proposal.person.name}`} />
            </Card>
          )}
          {(["labelled", "linked"] as const).map((source) => {
            const list = rows.filter((r) => r.source === source);
            if (!list.length) return null;
            const all = list.every((r) => r.tick);
            return (
              <Section
                key={source}
                title={`${source === "labelled" ? "Labelled for them" : "Already paid back"} (${list.length})`}
                action={all ? "Untick all" : "Tick all"}
                onAction={() => setRows((now) => now.map((r) => (r.source === source ? { ...r, tick: !all } : r)))}
              >
                <Group>
                  {[...list].reverse().map((row) => {
                    const owed = rowOwed(row);
                    const fields = shareFromFields(row.mode, row.value);
                    const shareText = isShareError(fields) ? "share?" : describeShare(shareOf(fields));
                    return (
                      <ListItem
                        key={row.transactionId}
                        left={<Checkbox checked={row.tick} onChange={(on) => update(row.transactionId, { tick: on })} label={row.label || row.description} />}
                        title={row.label || row.description}
                        subtitle={`${fmtDate(row.date)} · ${money(row.amountOut)} · ${shareText}${row.repaid > 0.005 ? ` · ${money(row.repaid)} repaid` : ""}\n${row.confidence === "low" ? "Check: " : ""}${row.reason}`}
                        value={owed === null ? "—" : money(owed)}
                        valueTone={row.confidence === "low" ? "amber" : undefined}
                        onPress={() => setEditing(row)}
                      />
                    );
                  })}
                </Group>
              </Section>
            );
          })}
          {!!proposal.links.length && (
            <Section title="Repayments to link">
              <Group>
                {proposal.links.map((group) => (
                  <ListItem
                    key={group.repayment.id}
                    left={
                      <Checkbox
                        checked={links.includes(group.repayment.id)}
                        onChange={(on) => setLinks((now) => (on ? [...now, group.repayment.id] : now.filter((x) => x !== group.repayment.id)))}
                        label={group.repayment.label || group.repayment.description}
                      />
                    }
                    title={group.repayment.label || group.repayment.description}
                    subtitle={`${fmtDate(group.repayment.date)} · ${MATCH_LABELS[group.match]} · ${group.links
                      .map((l) => `${l.label || l.description} ${money(l.amount)}`)
                      .join(", ")}`}
                    value={`+${money(group.repayment.amountIn)}`}
                    valueTone="green"
                  />
                ))}
              </Group>
            </Section>
          )}
        </>
      )}
      <Sheet
        visible={!!editing}
        onClose={() => setEditing(null)}
        title={editing ? editing.label || editing.description : undefined}
        subtitle={editing ? `${fmtDate(editing.date)} · ${money(editing.amountOut)}` : undefined}
        footer={<Button title="Done" onPress={() => setEditing(null)} />}
      >
        {editing && (
          <>
            <Txt muted size={13}>
              {editing.reason}
            </Txt>
            <ShareInput
              mode={rows.find((r) => r.transactionId === editing.transactionId)?.mode || "full"}
              value={rows.find((r) => r.transactionId === editing.transactionId)?.value || ""}
              onMode={(mode) => update(editing.transactionId, { mode, tick: true })}
              onValue={(value) => update(editing.transactionId, { value, tick: true })}
            />
            {(() => {
              const row = rows.find((r) => r.transactionId === editing.transactionId);
              const owed = row ? rowOwed(row) : null;
              return owed !== null ? <Pill label={`${money(owed)} owed`} tone="purple" /> : null;
            })()}
          </>
        )}
      </Sheet>
    </Screen>
  );
}
