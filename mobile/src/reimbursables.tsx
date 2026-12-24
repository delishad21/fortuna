import { EMPTY, ENTRY_TYPE, REIMBURSEMENTS, amountInEntriesWaiting } from "../../frontend/shared/glossary";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { PanResponder, Pressable, RefreshControl, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useApi, useResource } from "./api";
import { TransactionThumb } from "./images";
import {
  ActionMenu, Button, Card, Checkbox, Choice, confirm, DateField, fmtDate, Group, IconBubble, Input, money, notice, Screen, Section, Segmented, Sheet,
  StatGrid, State, styles, tap, toast, Txt, useTheme,
} from "./ui";
import {
  amountForSlider, parseAmount, percentLabel, percentOf, rowsFromFlag, sharesFromRows, sharesProblem, sharesSummary, sharesTotals, splitEvenly,
  type PersonRow, type ReimbursableInput,
  cleanOwedBy, flagFromRow, groupOwed, initialOf, linksTotal, MATCH_LABELS, MATCH_ORDERS, OWED_BY_MAX, owedByKey, owedBySuggestions, owedSummary,
  entryTitle, mergeConfirmText, proposalFromSuggestion, proposalSummary, reimbursementInput, renameDoneText, renameProblem, settlesSummary, suggestionPeople, withoutPerson, type MatchOrder, type OwedByName,
  type OwedByRename, type OwedGroup, type ReimbursableFlag, type ReimbursableShare, type ReimbursableSummary, type ReimbursementOverview, type RepaymentLink, type RepaymentMatch,
  type RepaymentProposal,
  defaultPaidBackAccount, paidBackDone, paidBackProblem, type PaidBackOptions,
} from "../../frontend/shared/reimbursables";
import type { Account } from "../../frontend/shared/accountTypes";

const EPS = 0.005;
const round2 = (value: number) => Math.round(value * 100) / 100;

/** A field's label with a muted "Optional" on its right. */
function OptionalLabel({ label, optional = true }: { label: string; optional?: boolean }) {
  return (
    <View style={[styles.between, { alignItems: "baseline" }]}>
      <Txt bold size={13}>{label}</Txt>
      {optional && <Txt muted size={12}>{REIMBURSEMENTS.optional}</Txt>}
    </View>
  );
}

/** A person's initial in a circle. */
export function PersonInitial({ name, size = 20, active = false }: { name: string; size?: number; active?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", backgroundColor: active ? colors.purple : colors.tint }}>
      <Txt bold size={Math.round(size * 0.48)} style={{ color: active ? "#FFFFFF" : colors.purple }}>{initialOf(name)}</Txt>
    </View>
  );
}

/** Who owes it, on a row's meta line: the initial circle, the name and what is owed. */
export function PersonChip({ name, amount }: { name: string; amount?: string }) {
  const { colors } = useTheme();
  return (
    <View accessibilityLabel={`${REIMBURSEMENTS.owedBy} ${name}${amount ? `, ${amount}` : ""}`}
      style={{ flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", maxWidth: "100%", borderRadius: 999, paddingLeft: 2, paddingRight: 8, paddingVertical: 2, backgroundColor: colors.sunken }}>
      <PersonInitial name={name} size={16} />
      <Txt bold size={11} numberOfLines={1} style={{ flexShrink: 1 }}>{name}</Txt>
      {!!amount && <Txt muted size={11}>{amount}</Txt>}
    </View>
  );
}

/**
 * The Owed by field: free text with the names used before as chips under it
 * (the most recent when empty, the matching ones while typing). Tapping a
 * chip fills it in; tapping it again clears it. Optional.
 */
export function OwedByInput({ value, onChange, visible = true, placeholder = "Who owes it?", hint, label = REIMBURSEMENTS.owedBy, optional = true }: {
  value: string;
  onChange: (value: string) => void;
  /** Load the names only while shown. */
  visible?: boolean;
  placeholder?: string;
  hint?: string;
  label?: string;
  /** Shows "Optional" beside the label (default). */
  optional?: boolean;
}) {
  const { colors } = useTheme();
  const names = useResource<OwedByName[]>(visible ? "getOwedByNames" : "");
  const list = names.data ?? [];
  const typed = owedByKey(value);
  const exact = list.find((entry) => owedByKey(entry.name) === typed);
  const recent = owedBySuggestions(list, "");
  const chips = exact ? (recent.includes(exact.name) ? recent : [exact.name, ...recent.slice(0, 5)]) : owedBySuggestions(list, value);
  return (
    <View style={{ gap: 7 }}>
      <OptionalLabel label={label} optional={optional} />
      <Input value={value} onChangeText={onChange} placeholder={placeholder} maxLength={OWED_BY_MAX} autoCapitalize="words" autoCorrect={false}
        accessibilityLabel={label} hint={hint} />
      {!!chips.length && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {chips.map((name) => {
            const on = owedByKey(name) === typed;
            return (
              <Pressable key={name} accessibilityRole="button" accessibilityLabel={name} accessibilityState={{ selected: on }}
                onPress={() => { tap(); onChange(on ? "" : name); }}
                style={({ pressed }) => ({
                  flexDirection: "row", alignItems: "center", gap: 6, minHeight: 34, borderRadius: 999, paddingLeft: 5, paddingRight: 12,
                  borderWidth: 1, borderColor: on ? colors.purple : colors.line, backgroundColor: on ? colors.tint : pressed ? colors.sunken : colors.card,
                })}>
                <PersonInitial name={name} size={22} active={on} />
                <Txt bold size={13} numberOfLines={1} style={{ color: on ? colors.purple : colors.text, flexShrink: 1 }}>{name}</Txt>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

/**
 * Marks an expense reimbursable, or edits it. One expense: who owes it, one
 * row per person (a name with the names used before, an amount and a slider
 * for their percentage of the expense, linked both ways), Split evenly, what
 * is left unassigned and a note. Several at once: one person and an amount
 * per expense. `submit` saves somewhere else (a staged row) instead of the
 * ledger; null clears it.
 */
export function ReimbursableSheet({ visible, ids, current, amountOut, onClose, onSaved, submit }: {
  visible: boolean;
  ids: string[];
  current?: ReimbursableFlag | null;
  amountOut?: number;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  submit?: (input: ReimbursableInput | null) => Promise<void>;
}) {
  if (ids.length > 1 || !(amountOut && amountOut > 0))
    return <BulkReimbursableSheet visible={visible} ids={ids} current={current} amountOut={amountOut} onClose={onClose} onSaved={onSaved} submit={submit} />;
  return <SharesSheet visible={visible} ids={ids} current={current} amountOut={amountOut} onClose={onClose} onSaved={onSaved} submit={submit} />;
}

type SheetProps = Parameters<typeof ReimbursableSheet>[0];

function SharesSheet({ visible, ids, current, amountOut, onClose, onSaved, submit }: SheetProps & { amountOut: number }) {
  const { call } = useApi();
  const next = useRef(0);
  const key = () => `p${(next.current += 1)}`;
  const [rows, setRows] = useState<PersonRow[]>(() => rowsFromFlag(current, amountOut, key));
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const names = useResource<OwedByName[]>(visible ? "getOwedByNames" : "");
  const shareKey = (current?.shares ?? []).map((share) => `${share.name}:${share.owed}`).join("|");
  useEffect(() => {
    if (!visible) return;
    setRows(rowsFromFlag(current, amountOut, key));
    setNote(current?.note || "");
  }, [visible, current?.owed, current?.note, current?.owedBy, shareKey, amountOut]);
  const totals = sharesTotals(rows, amountOut);
  const problem = sharesProblem(rows, amountOut);
  const update = (index: number, patch: Partial<PersonRow>) => setRows((previous) => previous.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  const addPerson = () => {
    tap();
    setRows((previous) => {
      const left = sharesTotals(previous, amountOut).unassigned;
      return [...previous, { key: key(), name: "", amount: left > 0 ? left.toFixed(2) : "" }];
    });
  };
  const evenly = (withMe: boolean) => {
    tap();
    const parts = splitEvenly(amountOut, rows.length, withMe);
    setRows((previous) => previous.map((row, index) => ({ ...row, amount: parts[index] })));
  };
  const save = async (clear = false) => {
    setSaving(true);
    try {
      const input: ReimbursableInput | null = clear ? null : { shares: sharesFromRows(rows, amountOut), note: note.trim() || null };
      if (submit) await submit(input);
      else if (!input) await call("clearTransactionsReimbursable", ids);
      else {
        const result = await call("setTransactionsReimbursable", { ids, ...input });
        if (result.skipped.length) toast(result.skipped[0].reason);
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
    <Sheet visible={visible} title="Reimbursable" subtitle={`Of ${money(amountOut)}`} onClose={onClose}>
      <OptionalLabel label={REIMBURSEMENTS.owedBy} optional={false} />
      {rows.map((row, index) => (
        <PersonShareRow key={row.key} row={row} index={index} rows={rows} total={amountOut} names={names.data ?? []}
          onChange={(patch) => update(index, patch)}
          onRemove={rows.length > 1 ? () => { tap(); setRows((previous) => previous.filter((_, at) => at !== index)); } : undefined} />
      ))}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Button compact secondary icon="add" title="Add person" disabled={rows.length >= 30} onPress={addPerson} />
        <Button compact secondary title="Split evenly" onPress={() => evenly(false)} />
        <Button compact secondary title="Split evenly with me" onPress={() => evenly(true)} />
      </View>
      <View style={[styles.between, { flexWrap: "wrap", rowGap: 2 }]} accessibilityLiveRegion="polite">
        <Txt size={13}>Owed {money(totals.assigned)}</Txt>
        {totals.over > 0
          ? <Txt size={13} tone="red">{money(totals.over)} more than the expense</Txt>
          : <Txt muted size={13}>Left unassigned {money(totals.unassigned)} · {percentLabel(percentOf(totals.unassigned, amountOut))}</Txt>}
      </View>
      <OptionalLabel label="Note" />
      <Input value={note} onChangeText={setNote} placeholder="What it was for" maxLength={500} accessibilityLabel="Note" />
      {!!problem && !!rows.some((row) => row.name.trim() || row.amount.trim()) && <Txt muted size={12}>{problem}</Txt>}
      <Button title={current ? "Save" : "Mark reimbursable"} loading={saving} disabled={!!problem} onPress={() => void save()} />
      {!!current && <Button secondary title="Unmark" disabled={saving} onPress={() => void save(true)} />}
    </Sheet>
  );
}

/**
 * One person in the sheet: their name (the names used before as chips until
 * a known one is picked), what they owe, and a slider for their percentage of
 * the expense. The slider sets the amount (never past what the others leave);
 * typing an amount moves the slider.
 */
function PersonShareRow({ row, index, rows, total, names, onChange, onRemove }: {
  row: PersonRow;
  index: number;
  rows: PersonRow[];
  total: number;
  names: OwedByName[];
  onChange: (patch: Partial<PersonRow>) => void;
  onRemove?: () => void;
}) {
  const { colors } = useTheme();
  const amount = parseAmount(row.amount) ?? 0;
  const percent = percentOf(amount, total);
  const label = cleanOwedBy(row.name) || `person ${index + 1}`;
  const taken = new Set(rows.filter((_, at) => at !== index).map((other) => owedByKey(other.name)).filter(Boolean));
  const available = names.filter((entry) => !taken.has(owedByKey(entry.name)));
  const known = available.some((entry) => owedByKey(entry.name) === owedByKey(row.name));
  const chips = known ? [] : owedBySuggestions(available, row.name, 4);
  return (
    <View style={{ gap: 8, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card }}>
      <View style={[styles.row, { gap: 8 }]}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Input value={row.name} onChangeText={(name: string) => onChange({ name })} placeholder={rows.length > 1 ? "Name" : "Who owes it? (optional)"}
            maxLength={OWED_BY_MAX} autoCapitalize="words" autoCorrect={false} accessibilityLabel={`Name of person ${index + 1}`}
            style={{ minWidth: 0, width: "100%" }} />
        </View>
        <View style={{ width: 96 }}>
          <Input value={row.amount} onChangeText={(value: string) => onChange({ amount: value })} placeholder="0.00" keyboardType="decimal-pad"
            accessibilityLabel={`Amount ${label} owes`} style={{ textAlign: "right", minWidth: 0, width: "100%" }}
            onBlur={() => { const value = parseAmount(row.amount); if (value !== null) onChange({ amount: value.toFixed(2) }); }} />
        </View>
        {onRemove && (
          <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${label}`} onPress={onRemove} hitSlop={8}
            style={({ pressed }) => ({ width: 32, height: 32, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? colors.sunken : "transparent" })}>
            <Ionicons name="close" size={18} color={colors.muted} />
          </Pressable>
        )}
      </View>
      <View style={[styles.row, { gap: 10 }]}>
        <PercentSlider value={percent} label={`Share of the expense for ${label}`} valueText={`${percentLabel(percent)}, ${money(amount)}`}
          onChange={(value) => onChange({ amount: amountForSlider(rows, index, value, total) })} />
        <Txt muted size={12} style={{ width: 44, textAlign: "right" }}>{percentLabel(percent)}</Txt>
      </View>
      {!!chips.length && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {chips.map((name) => (
            <Pressable key={name} accessibilityRole="button" accessibilityLabel={`${name} for person ${index + 1}`} onPress={() => { tap(); onChange({ name }); }}
              style={({ pressed }) => ({
                flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32, borderRadius: 999, paddingLeft: 4, paddingRight: 10,
                borderWidth: 1, borderColor: colors.line, backgroundColor: pressed ? colors.sunken : colors.card,
              })}>
              <PersonInitial name={name} size={20} />
              <Txt bold size={12} numberOfLines={1} style={{ flexShrink: 1 }}>{name}</Txt>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

/**
 * A 0–100% slider: drag or tap the track; screen readers adjust it in steps
 * of 5. Built on PanResponder, so it needs no native module.
 */
function PercentSlider({ value, onChange, label, valueText }: { value: number; onChange: (percent: number) => void; label: string; valueText: string }) {
  const { colors } = useTheme();
  const width = useRef(1);
  const start = useRef(0);
  const change = useRef(onChange);
  change.current = onChange;
  const current = useRef(value);
  current.current = value;
  const responder = useMemo(() => {
    const set = (x: number) => change.current(Math.round(Math.min(Math.max(x / width.current, 0), 1) * 100));
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        start.current = event.nativeEvent.locationX;
        set(start.current);
      },
      onPanResponderMove: (_event, gesture) => set(start.current + gesture.dx),
    });
  }, []);
  const at = Math.min(Math.max(value, 0), 100);
  return (
    <View
      {...responder.panHandlers}
      onLayout={(event) => { width.current = Math.max(event.nativeEvent.layout.width, 1); }}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(at), text: valueText }}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(at)}
      aria-valuetext={valueText}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(event) => change.current(Math.min(Math.max(Math.round(current.current) + (event.nativeEvent.actionName === "increment" ? 5 : -5), 0), 100))}
      style={{ flex: 1, height: 32, justifyContent: "center" }}
    >
      <View pointerEvents="none" style={{ height: 6, borderRadius: 3, backgroundColor: colors.sunken, overflow: "hidden" }}>
        <View style={{ width: `${at}%`, height: 6, backgroundColor: colors.purple }} />
      </View>
      <View pointerEvents="none" style={{
        position: "absolute", left: `${at}%`, marginLeft: -11, width: 22, height: 22, borderRadius: 11,
        backgroundColor: colors.card, borderWidth: 2, borderColor: colors.purple,
      }} />
    </View>
  );
}

/** Several expenses at once: one person (or each keeps theirs) and an amount per expense. */
function BulkReimbursableSheet({ visible, ids, current, amountOut, onClose, onSaved, submit }: SheetProps) {
  const { call } = useApi();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [owedBy, setOwedBy] = useState("");
  const [saving, setSaving] = useState(false);
  const several = ids.length > 1;
  useEffect(() => {
    setAmount(current && current.owed !== amountOut ? current.owed.toFixed(2) : "");
    setNote(current?.note || "");
    setOwedBy(current?.owedBy || "");
  }, [visible, current?.owed, current?.note, current?.owedBy, amountOut]);
  const save = async (clear = false) => {
    setSaving(true);
    try {
      const input = clear ? null : reimbursementInput(amount, note, amountOut, { name: owedBy, keepWhenEmpty: several });
      if (submit) await submit(input);
      else if (!input) await call("clearTransactionsReimbursable", ids);
      else {
        const result = await call("setTransactionsReimbursable", { ids, ...input });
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
      <OwedByInput value={owedBy} onChange={setOwedBy} visible={visible} placeholder={several ? "Who owes them?" : "Who owes it?"}
        hint={several ? "Left empty, each keeps who it's owed by." : undefined} />
      <OptionalLabel label={several ? "Amount owed per expense" : "Amount owed"} />
      <Input value={amount} onChangeText={setAmount} placeholder="Full amount" keyboardType="decimal-pad" accessibilityLabel="Amount owed" />
      <OptionalLabel label="Note" />
      <Input value={note} onChangeText={setNote} placeholder="What it was for" maxLength={500} accessibilityLabel="Note" />
      <Button title={current ? "Save" : "Mark reimbursable"} loading={saving} onPress={() => void save()} />
      {!!current && <Button secondary title="Unmark" disabled={saving} onPress={() => void save(true)} />}
    </Sheet>
  );
}

/** Who owes one or more owed items: the Owed by field in a sheet. Empty takes the name off. */
export function AssignSheet({ rows, onClose, onSaved }: {
  rows: Array<{ id: string; label: string | null; description: string; outstanding: number; owedBy?: string | null }> | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { call } = useApi();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const shared = rows?.length && rows.every((row) => row.owedBy && row.owedBy === rows[0].owedBy) ? rows[0].owedBy ?? "" : "";
  useEffect(() => setName(shared), [rows, shared]);
  if (!rows) return null;
  const total = money(linksTotal(rows.map((row) => ({ amount: row.outstanding }))));
  const save = async () => {
    setSaving(true);
    try {
      const result = await call("setReimbursableOwedBy", rows.map((row) => row.id), cleanOwedBy(name) || null);
      const count = rows.length - result.skipped.length;
      toast(`${itemCount(count)} ${result.owedBy ? `owed by ${result.owedBy}` : "not assigned"}`);
      onClose();
      await onSaved();
    } catch (error) {
      notice(error);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Sheet visible title={rows.length === 1 ? "Who owes this?" : "Who owes these?"} onClose={onClose}>
      <Txt muted numberOfLines={1}>
        {rows.length === 1 ? `${entryTitle(rows[0])} · ${total}` : `${itemCount(rows.length)} · ${total}`}
      </Txt>
      <OwedByInput value={name} onChange={setName} placeholder="Name"
        hint={shared && !cleanOwedBy(name) ? `Saving with no name moves ${rows.length === 1 ? "it" : "them"} to ${REIMBURSEMENTS.unassigned}.` : undefined} />
      <Button title="Save" loading={saving} disabled={!shared && !cleanOwedBy(name)} onPress={() => void save()} />
    </Sheet>
  );
}

/**
 * Renames a person in Owed by on every entry they owe (resolved ones too). A
 * name someone already has merges the two, after a confirm that says so.
 */
export function RenameSheet({ person, onClose, onSaved }: {
  person: string | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { call } = useApi();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => setName(person ?? ""), [person]);
  if (!person) return null;
  const problem = renameProblem(name);
  const unchanged = name.replace(/\s+/g, " ").trim() === person;
  const apply = async () => {
    const result = await call<OwedByRename>("renameOwedByPerson", person, name);
    toast(renameDoneText(result));
    onClose();
    await onSaved();
  };
  const save = async () => {
    setSaving(true);
    try {
      const preview = await call<OwedByRename>("renameOwedByPerson", person, name, true);
      if (preview.merged) confirm(`Merge into ${preview.merged.name}?`, mergeConfirmText(preview), apply, "Merge");
      else await apply();
    } catch (error) {
      notice(error);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Sheet visible title={`Rename ${person}`} onClose={onClose}>
      <Txt muted>Every entry owed by {person} gets the new name.</Txt>
      <OwedByInput value={name} onChange={setName} placeholder="Name" label="New name" optional={false}
        hint={problem && name.trim() ? problem : undefined} />
      <Button title="Rename" loading={saving} disabled={!!problem || unchanged} onPress={() => void save()} />
    </Sheet>
  );
}

/**
 * "Paid back" on a person's share: what they have left, today and PayLah
 * filled in (each can be changed; a part is fine), and one tap records the
 * incoming entry linked to their share. `person` picks the share on an
 * expense owed by several; otherwise the one with something left.
 */
export function PaidBackSheet({ target, onClose, onSaved }: {
  target: { transactionId: string; title: string; person?: string | null } | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { call } = useApi();
  const [options, setOptions] = useState<PaidBackOptions | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [shareId, setShareId] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const [account, setAccount] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setOptions(null);
    setError("");
    if (!target) return;
    let live = true;
    void Promise.all([call<PaidBackOptions>("getPaidBackOptions", target.transactionId), call<Account[]>("getAccounts", { includeArchived: false })])
      .then(([found, list]) => {
        if (!live) return;
        const open = found.shares.filter((share) => share.left > EPS);
        const share = open.find((item) => target.person && owedByKey(item.name) === owedByKey(target.person)) ?? open[0];
        setOptions(found);
        setAccounts(list);
        setShareId(share?.id ?? "");
        setAmount(share ? share.left.toFixed(2) : "");
        setDate(found.today);
        setAccount(defaultPaidBackAccount(list, found.account?.accountId));
      })
      .catch((reason) => live && setError((reason as Error).message));
    return () => {
      live = false;
    };
  }, [target?.transactionId, target?.person]);
  if (!target) return null;
  const open = options?.shares.filter((share) => share.left > EPS) ?? [];
  const share = open.find((item) => item.id === shareId);
  const problem = share ? paidBackProblem(amount, share.left) || (!account ? "Choose the account it came into" : "") : "";
  const save = async () => {
    if (!share) return;
    setSaving(true);
    try {
      const value = parseAmount(amount) as number;
      await call("recordPaidBack", { transactionId: target.transactionId, shareId: share.id, amount: value, date, account });
      toast(paidBackDone(share.name, value, money));
      onClose();
      await onSaved();
    } catch (reason) {
      notice(reason);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Sheet visible title={share?.name ? `${REIMBURSEMENTS.paidBack} by ${share.name}` : REIMBURSEMENTS.paidBack} onClose={onClose}
      footer={share ? <Button title={REIMBURSEMENTS.paidBack} loading={saving} disabled={!!problem} onPress={() => void save()} /> : undefined}>
      <Txt muted numberOfLines={1}>{target.title}{share ? ` · ${money(share.left)} left of ${money(share.owed)}` : ""}</Txt>
      {!options && !error && <Txt muted>Loading…</Txt>}
      {!!error && <Txt style={{ color: "#F23030" }}>{error}</Txt>}
      {options && !share && <Txt muted>Nothing is left to pay back on this.</Txt>}
      {share && (
        <View style={{ gap: 14 }}>
          {open.length > 1 && (
            <Segmented values={open.map((item) => item.id)} value={shareId}
              labels={Object.fromEntries(open.map((item) => [item.id, item.name ?? REIMBURSEMENTS.unassigned]))}
              onChange={(id) => {
                setShareId(id);
                const next = open.find((item) => item.id === id);
                if (next) setAmount(next.left.toFixed(2));
              }} />
          )}
          <Input label="Amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" inputMode="decimal"
            error={amount.trim() && problem && problem !== "Choose the account it came into" ? problem : undefined} />
          <DateField label="Date" value={date} onChange={setDate} />
          <Choice label="Into" value={account} onChange={setAccount}
            options={accounts.filter((item) => !item.archived).map((item) => ({ label: item.name, value: item.id, color: item.color }))} />
        </View>
      )}
    </Sheet>
  );
}

export function ReimbursableSection({ transaction, onChanged }: { transaction: any; onChanged: () => Promise<void> }) {
  const [visible, setVisible] = useState(false);
  const [paying, setPaying] = useState(false);
  const flag = flagFromRow(transaction);
  return (
    <View style={{ gap: 8 }}>
      {flag && (
        <View style={[styles.row, { gap: 8 }]}>
          {!!flag.owedBy && (flag.shares?.length ?? 0) < 2 && <PersonInitial name={flag.owedBy} size={24} />}
          <View style={{ flex: 1, gap: 1 }}>
            <Txt bold>{sharesSummary(flag, money)}</Txt>
            {!!flag.note && <Txt muted size={12} numberOfLines={2}>{flag.note}</Txt>}
          </View>
        </View>
      )}
      {flag && !flag.resolvedAt && <Button title={`${REIMBURSEMENTS.paidBack}…`} onPress={() => setPaying(true)} />}
      <Button title={flag ? "Edit reimbursable" : "Reimbursable…"} secondary onPress={() => setVisible(true)} />
      <ReimbursableSheet visible={visible} ids={[transaction.id]} current={flag} amountOut={Number(transaction.amountOut)}
        onClose={() => setVisible(false)} onSaved={onChanged} />
      <PaidBackSheet target={paying ? { transactionId: transaction.id, title: entryTitle(transaction) } : null}
        onClose={() => setPaying(false)} onSaved={onChanged} />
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
      <Button secondary title="Leave unmatched" disabled={busy} onPress={() => onSave(null)} />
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
export function RepaymentProposalCard({ proposal, title, navigation, onConfirmed, before, bare = false, summary, onLater, markReviewed = true }: {
  proposal: RepaymentProposal;
  title: string;
  navigation: any;
  onConfirmed: () => Promise<void>;
  /** Saves what is typed on the entry before any choice here; false stops it. */
  before?: () => Promise<boolean>;
  /** Inside a box that already frames it (an entry's Needs attention): no card of its own. */
  bare?: boolean;
  /** Shown instead of "Looks like it pays back…" and the match (the Reimbursements screen says it its own way). */
  summary?: React.ReactNode;
  /** Later without saving anything (the Reimbursements screen, where it is already a Reimbursement): just set it aside. */
  onLater?: () => void;
  markReviewed?: boolean;
}) {
  const { call } = useApi();
  const [saving, setSaving] = useState(false);
  const total = proposal.total ?? linksTotal(proposal.links);
  const available = proposal.available ?? total + proposal.unallocated;
  const amountIn = proposal.amountIn ?? available;
  const { choose, busy, sheet } = useConfirmRepayment(proposal.transactionId, onConfirmed, markReviewed);
  /** Runs a choice once what is typed on the entry is saved. */
  const after = async (work: () => unknown) => {
    if (!before) return work();
    setSaving(true);
    const saved = await before().finally(() => setSaving(false));
    if (saved) work();
  };
  const act = async (operation: string, message: string) => {
    setSaving(true);
    try {
      if (before && !(await before())) return;
      await call(operation, proposal.transactionId);
      toast(message);
      await onConfirmed();
    } catch (error) {
      notice(error);
    } finally {
      setSaving(false);
    }
  };
  const Frame = bare ? View : Card;
  return (
    <Frame style={bare ? { gap: 8 } : undefined}>
      {summary ?? (
        <>
          <Txt bold>{proposalSummary(total, proposal.links.length, money)}</Txt>
          <Txt muted size={12}>
            {MATCH_LABELS[proposal.match]}
            {available - total > EPS ? ` · ${money(available - total)} of ${money(available)} isn't matched` : ""}
          </Txt>
        </>
      )}
      {!!summary && available - total > EPS && <Txt muted size={12}>{`${money(available - total)} of ${money(available)} isn't matched`}</Txt>}
      {/* Accept and Review… side by side; Not a repayment and Later quieter, under them. */}
      <View style={[styles.row, { gap: 8 }]}>
        <Button compact title="Accept" loading={busy} disabled={saving} style={{ flex: 1 }}
          onPress={() => void after(() => choose(proposal.links.map(({ transactionId, amount }) => ({ transactionId, amount })), available))} />
        <Button compact secondary title="Review…" disabled={saving || busy} style={{ flex: 1 }}
          onPress={() => void after(() => navigation.navigate("LinkPicker", {
            subject: { transactionId: proposal.transactionId }, mode: "expenses", title,
            initial: proposal.links, confirm: { amountIn },
          }))} />
      </View>
      <View style={[styles.row, { gap: 20, marginTop: -2 }]}>
        <QuietButton title="Not a repayment" disabled={saving || busy}
          onPress={() => void act("dismissRepaymentSuggestion", "Won't be suggested again")} />
        <QuietButton title="Later" disabled={saving || busy}
          onPress={() => (onLater ? onLater() : void act("deferRepaymentSuggestion", "Left for Reimbursements"))} />
      </View>
      {sheet}
    </Frame>
  );
}

/** A text button for the quieter choices: muted, no box, a full-height tap target. */
function QuietButton({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled }} disabled={disabled} hitSlop={6}
      onPress={() => { tap(); onPress(); }}
      style={({ pressed }) => ({ minHeight: 32, justifyContent: "center", opacity: disabled ? 0.4 : pressed ? 0.6 : 1 })}>
      <Txt bold size={13} muted>{title}</Txt>
    </Pressable>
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
            <Checkbox checked={on} label={`${entryTitle(c)} · ${fmtDate(c.date)} · ${money(c.outstanding)} owed`}
              onChange={() => setTicked((old) => {
                const next = { ...old };
                if (on) delete next[c.transactionId];
                else next[c.transactionId] = (round2(Math.min(c.outstanding, Math.max(available - total, 0))) || c.outstanding).toFixed(2);
                return next;
              })} />
            {on && <Input value={ticked[c.transactionId]} keyboardType="decimal-pad" accessibilityLabel={`Amount for ${entryTitle(c)}`}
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


/** An owed item; one owed by several people is in each person's group with what they have left (share). */
type OwedRow = ReimbursementOverview["owed"][number] & { share?: ReimbursableShare };
type MoneyIn = ReimbursementOverview["unused"][number];

const THIS_YEAR = String(new Date().getFullYear());
/** "12 Dec", with the year when it isn't this year's. */
const shortDay = (date: string) => fmtDate(date, !date.startsWith(THIS_YEAR));
const itemCount = (count: number) => (count === 1 ? "1 item" : `${count} items`);

/**
 * Reimbursements, as on the web in one column: the two totals, the matches
 * Fortuna suggests, what is owed grouped by who owes it (Not assigned last;
 * tap a person to open them; long-press an item, or Select, to tick several
 * for the bar below, which can mark them resolved or assign them),
 * then the money in not yet matched.
 */
export function ReimbursementsScreen({ navigation }: any) {
  const { call } = useApi();
  const data = useResource<ReimbursementOverview>("getOutstandingReimbursements");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(false);
  const [matching, setMatching] = useState<string | null>(null);
  const [later, setLater] = useState<string[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<OwedRow | null>(null);
  const [assigning, setAssigning] = useState<OwedRow[] | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [paying, setPaying] = useState<{ transactionId: string; title: string; person: string | null } | null>(null);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const overview = data.data;
  const groups = useMemo(() => groupOwed(overview?.owed ?? []), [overview?.owed]);

  const run = async (task: () => Promise<string | void>) => {
    setBusy(true);
    try {
      const text = await task();
      await data.reload();
      if (text) toast(text);
    } catch (error) {
      notice(error);
    } finally {
      setBusy(false);
    }
  };
  const resolve = (ids: string[], resolved = true) =>
    run(async () => {
      await call("resolveReimbursement", ids, resolved);
      setSelected((old) => old.filter((id) => !ids.includes(id)));
      return resolved ? (ids.length === 1 ? "Marked resolved" : `Marked ${ids.length} resolved`) : "Open again";
    });
  const toggle = (id: string) => setSelected((old) => (old.includes(id) ? old.filter((x) => x !== id) : [...old, id]));
  const stopSelecting = () => {
    setSelecting(false);
    setSelected([]);
  };
  const reimbursedBy = (row: OwedRow) =>
    navigation.navigate("LinkPicker", { subject: { transactionId: row.id }, title: entryTitle(row), mode: "reimbursements" });

  if (!overview) return <Screen><State {...data} /></Screen>;
  const named = groups.filter((group) => group.person).length;
  const oldest = overview.owed.reduce<string | null>((min, row) => (!min || row.date < min ? row.date : min), null);
  const suggestions = overview.unused
    .map((row) => ({ row, proposal: proposalFromSuggestion(row) }))
    .filter((item): item is { row: MoneyIn; proposal: RepaymentProposal } => !!item.proposal && !later.includes(item.row.id));
  const picked = overview.owed.filter((row) => selected.includes(row.id));
  const openByDefault = groups.length <= 3;

  const footer = selecting ? (
    <View style={{ gap: 10 }}>
      <Txt bold>
        {picked.length ? `${picked.length} selected · ${money(linksTotal(picked.map((row) => ({ amount: row.outstanding }))))}` : "Tick items owed"}
      </Txt>
      <View style={[styles.row, { gap: 8, flexWrap: "wrap" }]}>
        <Button compact title="Mark resolved" disabled={!picked.length || busy} onPress={() => void resolve(picked.map((row) => row.id))} />
        <Button compact secondary title={REIMBURSEMENTS.assign} disabled={!picked.length || busy} onPress={() => setAssigning(picked)} />
        {picked.length === 1 && <Button compact secondary title={ENTRY_TYPE.reimbursedBy} onPress={() => reimbursedBy(picked[0])} />}
        <Button compact ghost title={picked.length ? "Clear selection" : "Done"} onPress={() => (picked.length ? setSelected([]) : stopSelecting())} />
      </View>
    </View>
  ) : null;

  return (
    <Screen footer={footer} refreshControl={<RefreshControl refreshing={data.loading} onRefresh={data.reload} />}>
      <StatGrid>
        <Figure
          label={REIMBURSEMENTS.owed}
          value={money(overview.totals.owed)}
          detail={overview.owed.length
            ? [itemCount(overview.owed.length), named ? (named === 1 ? "1 person" : `${named} people`) : "", oldest ? `oldest ${shortDay(oldest)}` : ""].filter(Boolean).join(" · ")
            : EMPTY.reimbursements}
        />
        <Figure
          label={REIMBURSEMENTS.unmatched}
          value={money(overview.totals.unused)}
          detail={overview.unused.length ? (overview.unused.length === 1 ? "1 payment" : `${overview.unused.length} payments`) : EMPTY.reimbursements}
        />
      </StatGrid>

      {!!suggestions.length && (
        <Section title={REIMBURSEMENTS.suggested}>
          {suggestions.map(({ row, proposal }) => {
            const names = suggestionPeople(proposal.links, overview.owed);
            return (
              <Card key={row.id}>
                <MoneyInLine row={row} figure={row.amountIn}
                  detail={row.amountIn - row.outstanding > EPS ? `${shortDay(row.date)} · ${money(row.outstanding)} not yet matched` : shortDay(row.date)} />
                <RepaymentProposalCard bare proposal={proposal} title={row.label || row.description} navigation={navigation} markReviewed={false}
                  onConfirmed={data.reload} onLater={() => setLater((old) => [...old, row.id])}
                  summary={
                    <View style={{ gap: 2 }}>
                      <Txt bold>{settlesSummary(proposal.total ?? 0, proposal.links.length, money)}</Txt>
                      <Txt muted size={12}>{[MATCH_LABELS[proposal.match], names.length ? `Owed by ${names.join(", ")}` : ""].filter(Boolean).join(" · ")}</Txt>
                    </View>
                  } />
              </Card>
            );
          })}
        </Section>
      )}

      <Section title={REIMBURSEMENTS.owed} action={overview.owed.length ? (selecting ? "Done" : "Select") : undefined}
        onAction={() => (selecting ? stopSelecting() : setSelecting(true))}>
        {/* Owed items still in To review: left out of the lists and totals until reviewed. */}
        {!!overview.waiting?.count && (
          <Txt size={12} muted accessibilityRole="link" style={{ marginTop: -6, paddingHorizontal: 4 }} onPress={() => navigation.navigate("Review")}>
            {amountInEntriesWaiting(money(overview.waiting.owed), overview.waiting.count)}
          </Txt>
        )}
        {!overview.owed.length && <Card><Txt muted>{EMPTY.reimbursements}</Txt></Card>}
        {groups.map((group) => (
          <PersonGroup key={group.key} group={group} open={toggled[group.key] ?? openByDefault}
            onToggle={() => setToggled((old) => ({ ...old, [group.key]: !(old[group.key] ?? openByDefault) }))}
            selecting={selecting} selected={selected}
            onPress={(row) => (selecting ? toggle(row.id) : navigation.navigate("Transaction", { id: row.id }))}
            onLongPress={(row) => {
              if (!selecting) {
                setSelecting(true);
                setSelected([row.id]);
              } else toggle(row.id);
            }}
            actions={(row) => [
              {
                label: `${REIMBURSEMENTS.paidBack}…`, icon: "cash-outline",
                onPress: () => setPaying({ transactionId: row.id, title: entryTitle(row), person: row.share?.name ?? group.person }),
              },
              { label: ENTRY_TYPE.reimbursedBy, icon: "link-outline", onPress: () => reimbursedBy(row) },
              // Several people: who owes what is changed with Edit….
              ...((row.shares?.length ?? 0) > 1 ? [] : [{ label: REIMBURSEMENTS.assign, icon: "person-add-outline", onPress: () => setAssigning([row]) }]),
              { label: "Mark resolved", icon: "checkmark-circle-outline", onPress: () => void resolve([row.id]) },
              { label: "Edit…", icon: "create-outline", onPress: () => setEditing(row) },
            ]}
            onRename={setRenaming} />
        ))}
      </Section>

      <Section title={REIMBURSEMENTS.unmatched}>
        {!overview.unused.length && <Card><Txt muted>{EMPTY.reimbursements}</Txt></Card>}
        {overview.unused.map((row) => (
          <Card key={row.id}>
            <MoneyInLine row={row} figure={row.outstanding}
              detail={`${shortDay(row.date)}${row.amountIn - row.outstanding > EPS ? ` · of ${money(row.amountIn)}` : ""}`}
              suggested={!!row.suggestion?.links.length && later.includes(row.id) ? () => setLater((old) => old.filter((id) => id !== row.id)) : undefined}
              menu={<ActionMenu title={row.label || row.description} trigger={(open) => <MoreButton onPress={open} />}
                actions={[{ label: row.links.length ? "Mark the rest resolved" : "Mark resolved", icon: "checkmark-circle-outline", onPress: () => void resolve([row.id]) }]} />} />
            {!!row.links.length && <Txt muted size={12}>Linked to {itemCount(row.links.length)} · {money(linksTotal(row.links))}</Txt>}
            {matching === row.id ? (
              <RepaymentMatchPanel transactionId={row.id} onClose={() => setMatching(null)}
                onDone={async () => { setMatching(null); await data.reload(); }} />
            ) : (
              <View style={[styles.row, { gap: 8 }]}>
                <Button compact secondary title="Match…" disabled={busy} onPress={() => setMatching(row.id)} />
                <Button compact secondary title="Link expenses…" disabled={busy}
                  onPress={() => navigation.navigate("LinkPicker", { subject: { transactionId: row.id }, title: row.label || row.description, mode: "expenses" })} />
              </View>
            )}
          </Card>
        ))}
      </Section>

      {!!overview.resolved.length && (
        <Button secondary title={`${REIMBURSEMENTS.resolved} (${overview.resolved.length})`} onPress={() => setHistory(!history)} />
      )}
      {history && (
        <Group>
          {overview.resolved.map((row) => (
            <View key={row.id + (row.kind ?? "")} style={[styles.row, { paddingHorizontal: 14, paddingVertical: 10, minHeight: 52 }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Txt numberOfLines={1}>{entryTitle(row)}</Txt>
                <Txt muted size={12}>
                  {shortDay(row.date)} · {money(row.amount)}
                  {row.kind === "rest" && row.restCategory ? ` · the rest (${money(row.outstanding ?? 0)}) is ${row.restCategory.name}` : ""}
                </Txt>
              </View>
              <Button compact ghost title="Undo" disabled={busy}
                onPress={() => void (row.kind === "rest"
                  ? run(async () => { await call("setReimbursementRemainder", row.id, null); return "The rest is unmatched again"; })
                  : resolve([row.id], false))} />
            </View>
          ))}
        </Group>
      )}

      <ReimbursableSheet visible={!!editing} ids={editing ? [editing.id] : []}
        current={editing ? { owed: editing.owed, note: editing.note, owedBy: editing.owedBy, shares: editing.shares } : null}
        amountOut={editing?.amountOut} onClose={() => setEditing(null)} onSaved={data.reload} />
      <AssignSheet rows={assigning} onClose={() => setAssigning(null)}
        onSaved={async () => { stopSelecting(); await data.reload(); }} />
      <PaidBackSheet target={paying} onClose={() => setPaying(null)} onSaved={data.reload} />
      <RenameSheet person={renaming} onClose={() => setRenaming(null)}
        onSaved={async () => { stopSelecting(); await data.reload(); }} />
    </Screen>
  );
}

/** A person's header (initial, name, items, since when, total) and, open, one row per item. */
function PersonGroup({ group, open, onToggle, selecting, selected, onPress, onLongPress, actions, onRename }: {
  group: OwedGroup<OwedRow>;
  open: boolean;
  onToggle: () => void;
  selecting: boolean;
  selected: string[];
  onPress: (row: OwedRow) => void;
  onLongPress: (row: OwedRow) => void;
  actions: (row: OwedRow) => Array<{ label: string; icon: string; onPress: () => void }>;
  /** Renames the person on every entry they owe. */
  onRename: (person: string) => void;
}) {
  const { colors } = useTheme();
  const name = group.person ?? REIMBURSEMENTS.unassigned;
  const person = group.person;
  return (
    <Group>
      <View style={[styles.row, { gap: 0, paddingRight: person && !selecting ? 6 : 0 }]}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${name}, ${money(group.total)}`}
        onPress={() => { tap(); onToggle(); }}
        style={({ pressed }) => [styles.row, { flex: 1, paddingLeft: 14, paddingRight: person && !selecting ? 4 : 14, paddingVertical: 12, minHeight: 60, backgroundColor: pressed ? colors.sunken : "transparent" }]}>
        {group.person ? <PersonInitial name={group.person} size={36} /> : (
          <View style={{ width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderStyle: "dashed", borderColor: colors.faint, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="person-outline" size={17} color={colors.muted} />
          </View>
        )}
        <View style={{ flex: 1, gap: 2 }}>
          <Txt bold numberOfLines={1} muted={!group.person}>{name}</Txt>
          <Txt muted size={12}>{itemCount(group.items.length)} · since {shortDay(group.since)}</Txt>
        </View>
        <Txt figure size={16}>{money(group.total)}</Txt>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={colors.faint} />
      </Pressable>
      {!!person && !selecting && (
        <ActionMenu title={person} actions={[{ label: REIMBURSEMENTS.rename, icon: "create-outline", onPress: () => onRename(person) }]}
          trigger={(openMenu) => <MoreButton onPress={openMenu} />} />
      )}
      </View>
      {open && group.items.map((row) => {
        const on = selected.includes(row.id);
        const partOf = Math.abs(row.outstanding - row.amountOut) > EPS;
        return (
          <View key={row.id} style={[styles.row, { gap: 0, paddingRight: selecting ? 0 : 6, backgroundColor: on ? colors.tint : "transparent" }]}>
            <Pressable accessibilityRole="button" accessibilityLabel={`${entryTitle(row)}, ${money(row.outstanding)}`}
              accessibilityState={selecting ? { selected: on } : undefined}
              onPress={() => { tap(); onPress(row); }} onLongPress={() => onLongPress(row)}
              style={({ pressed }) => [styles.row, {
                flex: 1, paddingLeft: 14, paddingRight: selecting ? 14 : 4, paddingVertical: 8, minHeight: 56, gap: 10,
                backgroundColor: pressed ? colors.sunken : "transparent",
              }]}>
              {selecting && <Checkbox checked={on} />}
              <TransactionThumb item={row} size={32} />
              <View style={{ flex: 1, gap: 1 }}>
                <Txt numberOfLines={1}>{withoutPerson(row.label || row.description, group.person)}</Txt>
                <Txt muted size={12} numberOfLines={1}>
                  {shortDay(row.date)}
                  {row.share && (row.shares?.length ?? 0) > 1
                    ? ` · ${money(row.share.owed)} share${(row.share.repaid ?? 0) > EPS ? `, ${money(row.share.repaid ?? 0)} repaid` : ""}`
                    : ""}
                </Txt>
              </View>
              <View style={{ alignItems: "flex-end" }}>
                <Txt mono size={14}>{money(row.outstanding)}</Txt>
                {partOf && <Txt muted size={12}>of {money(row.amountOut)}</Txt>}
              </View>
            </Pressable>
            {!selecting && <ActionMenu title={entryTitle(row)} actions={actions(row)} trigger={(open) => <MoreButton onPress={open} />} />}
          </View>
        );
      })}
    </Group>
  );
}

/** A money in's line: icon, name, detail (and "Suggested" when its suggestion was set aside), the amount, its menu. */
function MoneyInLine({ row, figure, detail, suggested, menu }: {
  row: MoneyIn;
  figure: number;
  detail: string;
  suggested?: () => void;
  menu?: React.ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.row}>
      <IconBubble tone="neutral" icon="arrow-down" size={36} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt bold numberOfLines={1}>{row.label || row.description}</Txt>
        <Txt muted size={12}>
          {detail}
          {suggested ? <Txt size={12} style={{ color: colors.purple }} onPress={suggested}> · Show suggestion</Txt> : null}
        </Txt>
      </View>
      <Txt figure size={16}>{money(figure)}</Txt>
      {menu}
    </View>
  );
}

/** A total over its label (the label may take two lines), with a line of detail. */
function Figure({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <Card style={{ flex: 1, minWidth: "45%", gap: 6 }}>
      <Txt caps muted numberOfLines={2}>{label}</Txt>
      <Txt figure size={20} numberOfLines={1} adjustsFontSizeToFit>{value}</Txt>
      <Txt muted size={12} numberOfLines={2}>{detail}</Txt>
    </Card>
  );
}

/** A row's "…": the icon alone, with a full-size tap target, so a long list isn't a column of boxes. */
function MoreButton({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="More actions" hitSlop={6} onPress={() => { tap(); onPress(); }}
      style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? colors.sunken : "transparent" })}>
      <Ionicons name="ellipsis-horizontal" size={18} color={colors.muted} />
    </Pressable>
  );
}
