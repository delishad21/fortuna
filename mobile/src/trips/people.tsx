import React, { useEffect, useState } from "react";
import { RefreshControl, View } from "react-native";
import { useApi, useResource } from "../api";
import {
  ActionMenu,
  Banner,
  Button,
  Card,
  Checkbox,
  Choice,
  confirm,
  DateField,
  Empty,
  fmtDate,
  Group,
  Heading,
  Input,
  KeyValue,
  money,
  notice,
  Screen,
  Section,
  Segmented,
  Sheet,
  State,
  styles,
  toast,
  Txt,
} from "../ui";
import { isViewer, ViewerBanner } from "./common";

const NO_WALLET = "none";
const BANK = "bank:";
const openItems = (person: any, entryId?: string) =>
  (person?.items || []).filter((i: any) => i.base > 0.005 && (!entryId || i.entryId === entryId));
const netOf = (items: any[]) =>
  Math.round(items.reduce((s, i) => s + (i.incoming ? i.base : -i.base), 0) * 100) / 100;

function PersonCard({ person, base, viewer, onSettle, onResolve, onSplit, canSplit, onPayments, onRename, onRemove }: any) {
  const items = openItems(person);
  const [expanded, setExpanded] = useState(false);
  const foreign = person.currencies.filter((c: any) => c.open > 0.005 && c.currency !== base);
  return (
    <Card style={{ gap: 10 }}>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Txt bold size={16}>
            {person.name}
          </Txt>
          <Txt size={13} tone={person.netBase > 0.005 ? "green" : person.netBase < -0.005 ? "red" : undefined} muted={Math.abs(person.netBase) <= 0.005}>
            {person.netBase > 0.005
              ? `Owes you ${money(person.netBase, base)}`
              : person.netBase < -0.005
                ? `You owe ${money(-person.netBase, base)}`
                : items.length
                  ? "Evens out: settle to offset"
                  : person.items.length
                    ? "Settled up"
                    : "Nothing owed"}
          </Txt>
          {foreign.map((c: any) => (
            <Txt key={c.currency} muted size={12}>
              You owe {money(c.open, c.currency)} in {c.currency}
            </Txt>
          ))}
          {person.paidBase > 0 && (
            <Txt muted size={12}>
              Paid back {money(person.paidBase, base)}
            </Txt>
          )}
        </View>
        {!viewer && (
          <ActionMenu
            title={person.name}
            actions={[
              items.length > 0 && { label: "Settle", icon: "checkmark-done-outline", onPress: () => onSettle() },
              items.length > 0 && { label: "Mark resolved", icon: "checkmark-circle-outline", onPress: () => onResolve() },
              person.paidBase > 0 && { label: "Change what a payment covers", icon: "git-compare-outline", onPress: onPayments },
              { label: "Rename", icon: "create-outline", onPress: onRename },
              { label: "Remove", icon: "trash-outline", danger: true, onPress: onRemove },
            ].filter(Boolean)}
          />
        )}
      </View>
      {items.length > 0 && (
        <Button
          title={`${expanded ? "Hide" : "Show"} ${items.length} open ${items.length === 1 ? "item" : "items"}`}
          compact
          secondary
          icon={expanded ? "chevron-up" : "chevron-down"}
          onPress={() => setExpanded(!expanded)}
        />
      )}
      {expanded &&
        items.map((i: any) => (
          <View key={`${i.entryId}:${i.incoming}`} style={[styles.row, { gap: 8 }]}>
            <View style={{ flex: 1 }}>
              <Txt numberOfLines={1}>{i.description}</Txt>
              <Txt muted size={12}>
                {i.incoming ? "Their part" : "You owe"} {money(i.local, i.currency)}
                {i.currency !== base ? ` · ${money(i.base, base)}` : ""}
              </Txt>
            </View>
            {!viewer && (
              <ActionMenu
                title={i.description}
                actions={[
                  { label: "Settle this", icon: "checkmark-done-outline", onPress: () => onSettle(i.entryId) },
                  { label: "Mark resolved", icon: "checkmark-circle-outline", onPress: () => onResolve(i.entryId) },
                  i.incoming && canSplit(i.entryId) && { label: "Change split", icon: "git-branch-outline", onPress: () => onSplit(i.entryId) },
                ].filter(Boolean)}
              />
            )}
          </View>
        ))}
    </Card>
  );
}

/** Marks spending I paid as shared between people, my own part included. */
function SplitSheet({ visible, onClose, tripId, balances, entryId, onSaved }: any) {
  const { call } = useApi();
  const expenses: any[] = balances?.expenses || [];
  const people: any[] = balances?.people || [];
  const everyone = [{ id: "me", name: "Me" }, ...people.map((p) => ({ id: p.participantId, name: p.name }))];
  const [selected, setSelected] = useState("");
  const [mode, setMode] = useState("equal");
  const [rows, setRows] = useState<Record<string, { on: boolean; value: string }>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (visible) setSelected(entryId || expenses[0]?.id || "");
    setError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, entryId]);
  useEffect(() => {
    if (!visible) return;
    const target = expenses.find((e) => e.id === selected);
    const parts = people.flatMap((p) =>
      p.items.filter((i: any) => i.entryId === selected && i.incoming).map((i: any) => ({ id: p.participantId, value: i.original })),
    );
    if (!target || !parts.length) {
      setMode("equal");
      setRows({ me: { on: true, value: "1" } });
      return;
    }
    const mine = Number((target.local - parts.reduce((s: number, x: any) => s + x.value, 0)).toFixed(4));
    setMode("exact");
    setRows(
      Object.fromEntries([
        ["me", { on: mine > 0, value: mine > 0 ? String(mine) : "" }],
        ...parts.map((x: any) => [x.id, { on: true, value: String(x.value) }]),
      ]),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, selected]);
  const expense = expenses.find((e) => e.id === selected);
  const chosen = everyone.filter((p) => rows[p.id]?.on);
  const isSplit = people.some((p) => p.items.some((i: any) => i.entryId === selected && i.incoming));
  const save = async (clear = false) => {
    setError("");
    const parts = clear
      ? [{ participantId: null, value: 1 }]
      : chosen.map((p) => ({ participantId: p.id === "me" ? null : p.id, value: mode === "equal" ? 1 : Number(rows[p.id]?.value) }));
    if (parts.some((x) => !(x.value > 0))) return setError("Enter an amount for everyone ticked");
    setBusy(true);
    try {
      onSaved(await call("changeTripCosts", tripId, { action: "split", entryId: selected, mode: clear ? "equal" : mode, parts }));
      toast(clear ? "Split removed" : "Split saved");
      onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Split spending"
      subtitle="Their parts become what they owe you."
      footer={
        <>
          {!!error && <Txt tone="red" size={13}>{error}</Txt>}
          <Button title="Save split" icon="checkmark" loading={busy} disabled={busy || !expense || !chosen.length} onPress={() => void save()} />
          {isSplit && <Button title="Remove split" secondary disabled={busy} onPress={() => void save(true)} />}
        </>
      }
    >
      {expenses.length === 0 ? (
        <Txt muted size={13}>
          No spending that can be split. Spending that is already settled, reimbursed or shared with a trip member can't be split here.
        </Txt>
      ) : (
        <>
          <Choice
            label="Spending"
            value={selected}
            options={expenses.map((e) => ({ label: `${e.description} · ${money(e.local, e.currency)}`, value: e.id, hint: fmtDate(e.date) }))}
            onChange={setSelected}
          />
          <Segmented values={["equal", "exact", "shares"]} value={mode} onChange={setMode} labels={{ equal: "Equally", exact: "Amounts", shares: "Shares" }} />
          {everyone.map((p) => {
            const row = rows[p.id];
            return (
              <View key={p.id} style={{ gap: 6 }}>
                <Checkbox
                  checked={!!row?.on}
                  label={p.name}
                  onChange={(on) => setRows((o) => ({ ...o, [p.id]: { on, value: o[p.id]?.value || (mode === "shares" ? "1" : "") } }))}
                />
                {row?.on && mode !== "equal" && (
                  <Input
                    label={mode === "shares" ? `${p.name}'s shares` : `${p.name} (${expense?.currency || ""})`}
                    value={row.value}
                    keyboardType="decimal-pad"
                    onChangeText={(value: string) => setRows((o) => ({ ...o, [p.id]: { on: true, value } }))}
                  />
                )}
              </View>
            );
          })}
        </>
      )}
    </Sheet>
  );
}

/** Settles the balance with one person, or one item, from a bank repayment, a wallet or outside the wallets. */
function PersonSettleSheet({ visible, onClose, tripId, base, person, entryId, wallets, repayments, onSaved }: any) {
  const { call } = useApi();
  const items = openItems(person, entryId);
  const net = netOf(items);
  const theyPay = net > 0;
  const [method, setMethod] = useState(NO_WALLET);
  const [amount, setAmount] = useState("");
  const [rate, setRate] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!visible) return;
    setMethod(theyPay && repayments.length ? BANK + repayments[0].id : NO_WALLET);
    setAmount("");
    setRate("");
    setError("");
    setDate(new Date().toISOString().slice(0, 10));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, person?.participantId, entryId]);
  if (!person) return null;
  const repaymentId = method.startsWith(BANK) ? method.slice(BANK.length) : undefined;
  const wallet = (wallets || []).find((w: any) => w.id === method);
  const currency = String(wallet?.currency || base).toUpperCase();
  const same = items.filter((i: any) => String(i.currency).toUpperCase() === currency);
  const needsRate = !repaymentId && currency !== base && same.length === 0;
  const openLocal = same.length && currency !== base ? same.reduce((s: number, i: any) => s + i.local, 0) : null;
  const options = [
    ...(theyPay ? repayments.map((r: any) => ({ label: `Bank: ${r.description}`, value: BANK + r.id, hint: `${fmtDate(r.date)} · ${money(r.base, base)}` })) : []),
    ...(wallets || []).map((w: any) => ({ label: `${theyPay ? "Into" : "From"} ${w.name}`, value: w.id, hint: w.currency })),
    { label: `Outside the trip wallets (${base})`, value: NO_WALLET },
  ];
  const save = async () => {
    setError("");
    const value = amount.trim() ? Number(amount) : undefined;
    if (value !== undefined && !(value > 0)) return setError("Enter an amount above 0, or leave it empty to settle everything");
    if (needsRate && !(Number(rate) > 0)) return setError(`Enter the ${base} value of one ${currency}`);
    setBusy(true);
    try {
      onSaved(
        await call("changeTripCosts", tripId, {
          action: "settle",
          participantId: person.participantId,
          entryId: entryId || undefined,
          repaymentId,
          walletId: wallet?.id,
          amount: repaymentId ? undefined : value,
          rate: needsRate ? Number(rate) : undefined,
          date,
        }),
      );
      toast("Settled");
      onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const scope = entryId ? items[0]?.description || "this item" : "the balance";
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={`Settle with ${person.name}`}
      subtitle={
        (net === 0
          ? `Offsets what you owe each other on ${scope}.`
          : theyPay
            ? `${person.name} owes you ${money(net, base)} on ${scope}.`
            : `You owe ${person.name} ${money(-net, base)} on ${scope}.`) + " What you owe each other cancels out first."
      }
      footer={
        <>
          {!!error && <Txt tone="red" size={13}>{error}</Txt>}
          <Button title={net === 0 ? "Offset" : "Settle"} icon="checkmark" loading={busy} disabled={busy || !items.length} onPress={() => void save()} />
        </>
      }
    >
      {net !== 0 && <Choice label={theyPay ? "Paid back" : "Paid from"} value={method} options={options} onChange={setMethod} />}
      {net !== 0 && !repaymentId && (
        <Input
          label={`Amount (${currency})`}
          value={amount}
          placeholder={openLocal !== null ? `All open: ${money(openLocal, currency)}` : "Everything open"}
          keyboardType="decimal-pad"
          onChangeText={setAmount}
        />
      )}
      {net !== 0 && needsRate && <Input label={`${base} per 1 ${currency}`} value={rate} keyboardType="decimal-pad" onChangeText={setRate} />}
      {net !== 0 && !repaymentId && <DateField label="Date" value={date} onChange={setDate} />}
      {openLocal !== null && (
        <Txt muted size={12}>
          Settles in {currency}: items close by their {currency} amount, and the money enters the wallet at the {base} value of what it repaid.
        </Txt>
      )}
    </Sheet>
  );
}

export function PeopleScreen({ route, navigation }: any) {
  const { tripId } = route.params;
  const { call } = useApi();
  const trip = useResource("getTrip", tripId);
  const t = trip.data || route.params.trip;
  const viewer = isViewer(t);
  const balances = useResource("getTripBalances", tripId);
  const wallets = useResource("getWallets", tripId);
  const [editing, setEditing] = useState<any>(null);
  const [name, setName] = useState("");
  const [paying, setPaying] = useState<{ participantId: string; entryId?: string } | null>(null);
  const [splitting, setSplitting] = useState<{ entryId?: string } | null>(null);
  const base = balances.data?.baseCurrency || t?.baseCurrency || "SGD";
  const people: any[] = balances.data?.people || [];
  const save = async () => {
    try {
      if (editing.participantId) await call("renameTripParticipant", tripId, editing.participantId, name.trim());
      else await call("createTripParticipant", tripId, name.trim());
      toast(editing.participantId ? "Renamed" : `${name.trim()} added`);
      setEditing(null);
      await balances.reload();
    } catch (e) {
      notice(e);
    }
  };
  const resolve = (person: any, entryId?: string) => {
    const items = openItems(person, entryId);
    const net = netOf(items);
    confirm(
      entryId ? `Mark ${items[0]?.description || "this item"} resolved?` : `Mark everything with ${person.name} resolved?`,
      (Math.abs(net) <= 0.005
        ? "What you owe each other cancels out."
        : net > 0
          ? `You let ${person.name} off ${money(net, base)}; it stays part of your trip cost.`
          : `${person.name} lets you off ${money(-net, base)}; it no longer counts as your cost.`) + " No money moves.",
      async () => {
        await call("changeTripCosts", tripId, { action: "resolve", participantId: person.participantId, entryId });
        toast("Marked resolved");
        await balances.reload();
      },
      "Mark resolved",
    );
  };
  return (
    <Screen refreshControl={<RefreshControl refreshing={balances.loading && !!balances.data} onRefresh={balances.reload} />}>
      <Heading
        title="People"
        right={!viewer ? <Button title="Add" compact icon="person-add-outline" onPress={() => { setName(""); setEditing({}); }} /> : undefined}
      />
      <ViewerBanner trip={t} />
      <Banner
        tone="purple"
        icon="information-circle-outline"
        message="Split spending you paid to track what people owe you; add an entry paid by someone else to record what you owe them. Settle or mark resolved per person or per item."
      />
      {!viewer && people.length > 0 && (
        <Button title="Split spending" secondary icon="git-branch-outline" onPress={() => setSplitting({})} />
      )}
      <State {...balances} />
      {balances.data?.people?.length === 0 && (
        <Card>
          <Empty icon="people-outline" title="Nobody here yet" message="Add the people you share costs with on this trip." />
        </Card>
      )}
      {people.map((p: any) => (
        <PersonCard
          key={p.participantId}
          person={p}
          base={base}
          viewer={viewer}
          onSettle={(entryId?: string) => setPaying({ participantId: p.participantId, entryId })}
          onResolve={(entryId?: string) => resolve(p, entryId)}
          onSplit={(entryId: string) => setSplitting({ entryId })}
          canSplit={(entryId: string) => (balances.data?.expenses || []).some((e: any) => e.id === entryId)}
          onPayments={() => navigation.navigate("Settle", { tripId, trip: t, participantId: p.participantId })}
          onRename={() => {
            setName(p.name);
            setEditing(p);
          }}
          onRemove={() =>
            confirm(
              `Remove ${p.name}?`,
              "People with IOUs, split spending or settlements can't be removed. Delete or change those first.",
              async () => {
                await call("deleteTripParticipant", tripId, p.participantId);
                toast(`${p.name} removed`);
                await balances.reload();
              },
              "Remove",
            )
          }
        />
      ))}
      <Sheet
        visible={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.participantId ? "Rename person" : "Add a person"}
        footer={<Button title="Save" disabled={!name.trim()} onPress={() => void save()} />}
      >
        <Input label="Name" value={name} onChangeText={setName} autoFocus />
      </Sheet>
      <PersonSettleSheet
        visible={!!paying}
        onClose={() => setPaying(null)}
        tripId={tripId}
        base={base}
        person={people.find((p) => p.participantId === paying?.participantId)}
        entryId={paying?.entryId}
        wallets={wallets.data || []}
        repayments={balances.data?.repayments || []}
        onSaved={() => void balances.reload()}
      />
      <SplitSheet
        visible={!!splitting}
        onClose={() => setSplitting(null)}
        tripId={tripId}
        balances={balances.data}
        entryId={splitting?.entryId}
        onSaved={() => void balances.reload()}
      />
    </Screen>
  );
}
export function SettleScreen({ route, navigation }: any) {
  const { tripId, settlementEntryId } = route.params;
  const { call } = useApi();
  const trip = useResource("getTrip", tripId);
  const base = trip.data?.baseCurrency || "SGD";
  const entries = useResource("getTripPeopleEntries", tripId);
  const people = useResource("getTripParticipants", tripId);
  const all: any[] = entries.data || [];
  const fromSettlement = all.find((e) => e.id === settlementEntryId);
  const [personId, setPersonId] = useState(route.params.participantId || "");
  const [settlementId, setSettlementId] = useState(settlementEntryId || "");
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!personId && fromSettlement?.counterparty?.id) setPersonId(fromSettlement.counterparty.id);
  }, [fromSettlement, personId]);
  const settlements = all.filter((e) => e.type === "settlement" && e.counterparty?.id === personId);
  const ious = all
    .filter((e) => e.isIou && e.counterparty?.id === personId)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  useEffect(() => {
    if (!settlementId && settlements[0]) setSettlementId(settlements[0].id);
  }, [settlements, settlementId]);
  const person = (people.data || []).find((p: any) => p.id === personId);
  const save = async () => {
    setError("");
    const items = Object.entries(alloc)
      .filter(([, v]) => v !== "")
      .map(([iouEntryId, v]) => ({ iouEntryId, localAmount: Number(v) }));
    if (!items.length) return setError("Choose at least one IOU");
    if (items.some((i) => !(i.localAmount > 0))) return setError("Amounts must be above 0");
    setBusy(true);
    try {
      await call("setTripSettlementAllocations", tripId, settlementId, items);
      toast("Settlement saved");
      navigation.goBack();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen
      footer={
        <>
          {!!error && <Txt tone="red" size={13}>{error}</Txt>}
          <Button title="Save settlement" icon="checkmark" loading={busy} disabled={busy || !settlementId} onPress={() => void save()} />
        </>
      }
    >
      <Heading title="Settle up" subtitle={person ? `With ${person.name}` : undefined} />
      <State {...entries} />
      <Card>
        <Choice
          label="Person"
          value={personId}
          options={(people.data || []).map((p: any) => ({ label: p.name, value: p.id }))}
          onChange={(id) => {
            setPersonId(id);
            setSettlementId("");
            setAlloc({});
          }}
        />
        {personId && settlements.length === 0 && (
          <Txt muted size={13}>
            No settlements with {person?.name || "them"} yet. Add a "Settle up" entry from a wallet, or add the bank payment as a settlement from Add from bank.
          </Txt>
        )}
        {settlements.length > 0 && (
          <Choice
            label="Settlement"
            value={settlementId}
            options={settlements.map((s) => ({
              label: `${fmtDate(s.date)} · ${money(s.localAmount, s.localCurrency)}`,
              value: s.id,
              hint: s.localCurrency !== base ? `≈ ${money(s.baseAmount, base)} · ${s.description}` : s.description,
            }))}
            onChange={setSettlementId}
          />
        )}
      </Card>
      {personId && (
        <Section title="What it pays off">
          {ious.length === 0 ? (
            <Card>
              <Empty icon="receipt-outline" title={`You have no IOUs with ${person?.name || "them"}`} />
            </Card>
          ) : (
            ious.map((iou) => {
              const remaining = Math.max(0, Number(iou.localAmount) - Number(iou.iouSettledLocal || 0));
              const on = alloc[iou.id] !== undefined;
              return (
                <Card key={iou.id} style={{ gap: 8, opacity: on || remaining > 0 ? 1 : 0.55 }}>
                  <View style={styles.row}>
                    <Checkbox
                      checked={on}
                      label={`Settle ${iou.label || iou.description}`}
                      onChange={(c) =>
                        setAlloc((o) => {
                          const next = { ...o };
                          if (c) next[iou.id] = String(Math.round(remaining * 100) / 100);
                          else delete next[iou.id];
                          return next;
                        })
                      }
                    />
                    <View style={{ flex: 1 }}>
                      <Txt bold numberOfLines={1}>
                        {iou.label || iou.description}
                      </Txt>
                      <Txt muted size={12}>
                        {fmtDate(iou.date)} · {money(iou.localAmount, iou.localCurrency)} · {money(remaining, iou.localCurrency)} open
                      </Txt>
                    </View>
                  </View>
                  {on && (
                    <Input
                      label={`Amount (${iou.localCurrency})`}
                      value={alloc[iou.id]}
                      keyboardType="decimal-pad"
                      onChangeText={(v: string) => setAlloc((o) => ({ ...o, [iou.id]: v }))}
                    />
                  )}
                </Card>
              );
            })
          )}
        </Section>
      )}
    </Screen>
  );
}
export function ShareCostScreen({ route, navigation }: any) {
  const { tripId, item } = route.params;
  const { call } = useApi();
  const members = useResource("getTripMembers", tripId);
  const overview = useResource("getTripSharedOverview", tripId);
  const eligible = (members.data || []).filter((m: any) => !m.isMe && m.status === "active" && m.role !== "viewer");
  const total = Number(item.localAmount);
  const ratio = Number(item.baseAmount) ? total / Number(item.baseAmount) : 1;
  const [shares, setShares] = useState<Record<string, { on: boolean; amount: string }>>({});
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const splitEvenly = () => {
    const each = Math.floor((total / (eligible.length + 1)) * 100) / 100;
    setShares(Object.fromEntries(eligible.map((m: any) => [m.userId, { on: true, amount: String(each) }])));
  };
  useEffect(() => {
    if (ready || !members.data || !overview.data) return;
    const existing = overview.data.entries?.find((e: any) => e.id === item.id)?.shares || [];
    if (existing.length)
      setShares(
        Object.fromEntries(
          eligible.map((m: any) => {
            const s = existing.find((x: any) => x.userId === m.userId);
            return [m.userId, { on: !!s, amount: s ? String(Math.round(s.baseAmount * ratio * 100) / 100) : "" }];
          }),
        ),
      );
    else splitEvenly();
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members.data, overview.data]);
  const given = Object.values(shares).reduce((s, v) => s + (v.on ? Number(v.amount) || 0 : 0), 0);
  const mine = Math.round((total - given) * 100) / 100;
  const save = async () => {
    setError("");
    const list = eligible
      .map((m: any) => ({ memberUserId: m.userId, localAmount: shares[m.userId]?.on ? Number(shares[m.userId].amount) || 0 : 0 }))
      .filter((s: any) => s.localAmount > 0);
    if (Object.values(shares).some((s) => s.on && Number(s.amount) < 0)) return setError("Amounts can't be negative");
    if (mine < -0.005) return setError("Shares can't add up to more than the total");
    setBusy(true);
    try {
      await call("setTripEntryMemberShares", tripId, item.id, list);
      toast("Shares saved. They show up as IOUs for the others.");
      navigation.goBack();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen
      footer={
        <>
          {!!error && <Txt tone="red" size={13}>{error}</Txt>}
          <Button title="Save shares" icon="checkmark" loading={busy} disabled={busy} onPress={() => void save()} />
        </>
      }
    >
      <Heading title="Share cost" subtitle={`${item.label || item.description} · ${money(total, item.localCurrency)}`} />
      <State {...members} />
      {members.data && eligible.length === 0 && (
        <Banner tone="amber" icon="people-outline" message="No other active editors on this trip to share with." />
      )}
      <Card style={{ gap: 8 }}>
        <KeyValue label="Total" mono value={money(total, item.localCurrency)} />
        <KeyValue label="Your part" mono tone={mine < 0 ? "red" : "purple"} value={money(mine, item.localCurrency)} />
        <Button title="Split evenly" compact secondary icon="git-branch-outline" onPress={splitEvenly} />
      </Card>
      <Group>
        {eligible.map((m: any) => {
          const s = shares[m.userId] || { on: false, amount: "" };
          return (
            <View key={m.userId} style={{ padding: 14, gap: 8 }}>
              <View style={styles.row}>
                <Checkbox checked={s.on} label={`Share with ${m.name}`} onChange={(on) => setShares((o) => ({ ...o, [m.userId]: { ...s, on } }))} />
                <Txt bold style={{ flex: 1 }}>
                  {m.name}
                </Txt>
              </View>
              {s.on && (
                <Input
                  label={`Their share (${item.localCurrency})`}
                  value={s.amount}
                  keyboardType="decimal-pad"
                  onChangeText={(amount: string) => setShares((o) => ({ ...o, [m.userId]: { ...s, amount } }))}
                />
              )}
            </View>
          );
        })}
      </Group>
    </Screen>
  );
}
