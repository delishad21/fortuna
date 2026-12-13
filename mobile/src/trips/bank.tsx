import React, { useEffect, useState } from "react";
import { View } from "react-native";
import { useApi, useResource } from "../api";
import {
  Banner,
  Button,
  Card,
  Checkbox,
  Choice,
  Empty,
  fmtDate,
  Group,
  Heading,
  Input,
  ListItem,
  money,
  DateField,
  Screen,
  SearchBar,
  Section,
  Segmented,
  State,
  styles,
  toast,
  Txt,
} from "../ui";
import { PersonPicker } from "./common";

import {
  applyBulkToRow, bankDirection, buildAddFromBankPayload, defaultBankRowDraft,
  entryTypesFor, TRIP_BANK_ENTRY_TYPES, usesWallet, type BankCandidate, type BankRowDraft,
} from "../../../frontend/shared/tripBank";
import { TripCategoryChoice, useTripCategories } from "./category";

type Mode = "entries" | "funding" | "outgoing";
const TITLES: Record<Mode, string> = {
  entries: "Add from bank",
  funding: "Choose bank transaction",
  outgoing: "Funding from another trip",
};
export function BankPickerScreen({ route, navigation }: any) {
  const { tripId, fundingId } = route.params;
  const mode: Mode = route.params.mode || "entries";
  if (mode === "entries") return <BankReview tripId={tripId} navigation={navigation} />;
  return <FundingPicker {...{ tripId, fundingId, mode, navigation }} />;
}

function FundingPicker({ tripId, fundingId, mode, navigation }: { tripId: string; fundingId?: string; mode: Exclude<Mode, "entries">; navigation: any }) {
  const { call } = useApi();
  const wallets = useResource("getWallets", tripId);
  const trips = useResource(mode === "outgoing" ? "getTrips" : "");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [walletId, setWalletId] = useState("");
  const [sourceTripId, setSourceTripId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setOffset(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);
  const result = useResource(
    mode === "outgoing" ? "getOutgoingFundingEntryCandidates" : "getFundingCandidates",
    tripId,
    { search: query, limit: 30, offset, ...(mode === "outgoing" && sourceTripId ? { sourceTripId } : {}) },
  );
  const rows = result.data?.transactions || [];
  const submit = async () => {
    setError("");
    if (!selected.length) return;
    setBusy(true);
    try {
      if (mode === "outgoing") {
        const r = await call("addFundingsFromOutgoingEntries", tripId, { sourceEntryIds: selected, walletId: walletId || null });
        toast(`${r?.created ?? selected.length} funding rows added`);
      } else if (mode === "funding") {
        await call("reviewTripFundingMatch", tripId, fundingId, { action: "replace", bankTransactionId: selected[0] });
        toast("Bank transaction linked");
      }
      navigation.goBack();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const title = TITLES[mode];
  return (
    <Screen
      footer={
        <>
          {!!error && <Txt tone="red" size={13}>{error}</Txt>}
          <Button
            title={mode === "funding" ? "Link transaction" : `Add ${selected.length || ""} selected`.replace("  ", " ")}
            icon="checkmark"
            loading={busy}
            disabled={busy || !selected.length}
            onPress={() => void submit()}
          />
        </>
      }
    >
      <Heading title={title} />
      {mode === "outgoing" && (
        <Card>
          <Choice
            label="From trip"
            value={sourceTripId}
            options={[{ label: "Any trip", value: "" }, ...(trips.data || []).filter((t: any) => t.id !== tripId).map((t: any) => ({ label: t.name, value: t.id }))]}
            onChange={(v) => {
              setSourceTripId(v);
              setSelected([]);
            }}
          />
          <Choice
            label="Into wallet"
            value={walletId}
            options={[{ label: "Match by currency", value: "" }, ...(wallets.data || []).map((w: any) => ({ label: `${w.name} · ${w.currency}`, value: w.id, color: w.color }))]}
            onChange={setWalletId}
          />
        </Card>
      )}
      <Section title={selected.length ? `${selected.length} selected` : "Transactions"}>
        <SearchBar value={search} onChangeText={setSearch} placeholder="Search" />
        <State {...result} />
        {result.data && rows.length === 0 && (
          <Card>
            <Empty icon="search-outline" title="Nothing to add" message="No matching transactions that aren't already in a trip." />
          </Card>
        )}
        <Group>
          {rows.map((c: any) => {
            const on = selected.includes(c.id);
            const amountIn = Number(c.amountIn || 0);
            return (
              <ListItem
                key={c.id}
                left={<Checkbox checked={on} />}
                title={c.label || c.description}
                subtitle={`${fmtDate(c.date)}${c.accountIdentifier ? ` · ${c.accountIdentifier}` : ""}${c.trip?.name ? ` · ${c.trip.name}` : ""}`}
                value={c.localAmount != null ? money(c.localAmount, c.localCurrency) : `${amountIn > 0 ? "+" : "−"}${money(amountIn || c.amountOut)}`}
                valueTone={amountIn > 0 ? "green" : undefined}
                chevron={false}
                onPress={() =>
                  setSelected((o) => (on ? o.filter((x) => x !== c.id) : mode === "funding" ? [c.id] : [...o, c.id]))
                }
              />
            );
          })}
        </Group>
        {result.data && result.data.total > 30 && (
          <View style={styles.row}>
            <Button title="Previous" compact secondary style={{ flex: 1 }} disabled={!offset} onPress={() => setOffset(Math.max(0, offset - 30))} />
            <Button title="Next" compact secondary style={{ flex: 1 }} disabled={offset + 30 >= result.data.total} onPress={() => setOffset(offset + 30)} />
          </View>
        )}
      </Section>
    </Screen>
  );
}

type Candidate = BankCandidate & {
  description: string;
  label?: string;
  date: string;
  account?: { name: string };
  accountIdentifier?: string;
  currency?: string;
};

function BankReview({ tripId, navigation }: any) {
  const { call } = useApi();
  const trip = useResource("getTrip", tripId);
  const base = trip.data?.baseCurrency || "SGD";
  const wallets = useResource("getWallets", tripId);
  const accounts = useResource("getAccounts", { includeArchived: true });
  const categories = useTripCategories();
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState(new Map<string, Candidate>());
  const [drafts, setDrafts] = useState(new Map<string, BankRowDraft>());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const filter = (change: Record<string, string>) => {
    setOffset(0);
    setFilters((current) => ({ ...current, ...change }));
  };
  useEffect(() => {
    const timer = setTimeout(() => filter({ search: search.trim() }), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const dateFrom = filters.dateFrom ?? trip.data?.startDate?.slice(0, 10) ?? "";
  const dateTo = filters.dateTo ?? trip.data?.endDate?.slice(0, 10) ?? "";
  const result = useResource<{ transactions: Candidate[]; total: number }>(
    trip.data ? "getSourceTransactionCandidates" : "", tripId,
    { ...filters, dateFrom, dateTo, offset, limit: 30, includeUsed: true },
  );
  const rows = result.loading || result.error ? [] : result.data?.transactions || [];
  const available = rows.filter((row) => !row.usedBy && (row.currency || base) === base);
  const draftOf = (row: Candidate) => drafts.get(row.id) || defaultBankRowDraft(row, categories.data || []);
  const toggle = (items: Candidate[], checked: boolean) => {
    const next = new Map(selected);
    for (const row of items) {
      if (checked) next.set(row.id, row);
      else next.delete(row.id);
    }
    setSelected(next);
  };
  const chosen = Array.from(selected.values());
  const edit = (change: Partial<BankRowDraft>, items = chosen) => {
    const next = new Map(drafts);
    for (const row of items) next.set(row.id, applyBulkToRow(row, draftOf(row), change));
    setDrafts(next);
  };
  const walletCurrency = (id?: string) => (wallets.data || []).find((w: any) => w.id === id)?.currency?.toUpperCase() || base;
  const allChecked = available.every((row) => selected.has(row.id));
  const submit = async () => {
    setError("");
    const built = buildAddFromBankPayload(
      chosen.map((row) => ({ candidate: row, label: row.label || row.description, draft: draftOf(row) })),
      null,
    );
    if (!built.ok) return setError(built.error);
    setBusy(true);
    try {
      const saved = await call("addEntriesFromSourceTransactions", tripId, built.payload);
      toast(`${saved.created} added to this trip`);
      navigation.goBack();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen footer={<>
      {!!error && <Txt tone="red">{error}</Txt>}
      <Button title={`Add ${selected.size} to trip`} loading={busy} disabled={busy || !selected.size} onPress={() => void submit()} />
    </>}>
      <Heading title="Add from bank" subtitle="Trip categories don’t change the bank ledger." />
      <State {...trip} />
      <State {...categories} />
      <Card>
        <SearchBar value={search} onChangeText={setSearch} placeholder="Search transactions" />
        <View style={styles.row}>
          <View style={{ flex: 1 }}><DateField label="From" value={dateFrom} onChange={(dateFrom) => filter({ dateFrom })} /></View>
          <View style={{ flex: 1 }}><DateField label="To" value={dateTo} onChange={(dateTo) => filter({ dateTo })} /></View>
        </View>
        <View style={styles.row}>
          <Button compact ghost title="Trip dates" onPress={() => filter({
            dateFrom: trip.data?.startDate?.slice(0, 10) || "", dateTo: trip.data?.endDate?.slice(0, 10) || "",
          })} />
          <Button compact ghost title="All dates" onPress={() => filter({ dateFrom: "", dateTo: "" })} />
        </View>
        <State {...accounts} />
        <Choice label="Account" value={filters.accountId || ""} onChange={(accountId) => filter({ accountId })}
          options={[{ label: "All accounts", value: "" }, ...(accounts.data || []).map((account: any) => ({ label: account.name, value: account.id }))]} />
        <Segmented values={["", "out", "in"]} labels={{ "": "Both", out: "Money out", in: "Money in" }}
          value={filters.direction || ""} onChange={(direction) => filter({ direction })} />
      </Card>
      {selected.size > 0 && (
        <Card>
          <Choice label={`Set type for ${selected.size} selected`} value="" placeholder="Matching direction only"
            options={TRIP_BANK_ENTRY_TYPES} onChange={(entryType) => edit({ entryType })} />
          <TripCategoryChoice categories={categories} label="Set spending category" bulk value="" onChange={(categoryId) => edit({ categoryId })} />
          <Button compact ghost title="Clear selection" onPress={() => setSelected(new Map())} />
        </Card>
      )}
      <State {...result} data={result.loading ? null : result.data} />
      {!!available.length && <Button secondary compact title={allChecked ? "Deselect page" : "Select page"}
        onPress={() => toggle(available, !allChecked)} />}
      {result.data && !result.loading && !result.error && !rows.length && <Banner tone="neutral" message="No matching transactions. Try widening the dates." />}
      {rows.map((row) => {
        const checked = selected.has(row.id);
        const draft = draftOf(row);
        const blocked = row.usedBy ? (row.usedBy.thisTrip ? "Already in this trip" : "In " + row.usedBy.tripName)
          : row.currency && row.currency !== base ? "Requires " + base : "";
        return (
          <Card key={row.id}>
            <ListItem title={row.label || row.description} chevron={false}
              left={!blocked ? <Checkbox checked={checked} /> : undefined}
              subtitle={[fmtDate(row.date), row.account?.name || row.accountIdentifier, row.category && "Ledger: " + row.category.name, blocked].filter(Boolean).join(" · ")}
              value={(row.amountIn ? "+" : "−") + money(row.amountIn || row.amountOut || 0, row.currency || base)}
              onPress={blocked ? undefined : () => toggle([row], !checked)} />
            {checked && !blocked && <>
              <Choice label="Trip entry type" options={entryTypesFor(bankDirection(row))} value={draft.entryType}
                onChange={(entryType) => edit({ entryType }, [row])} />
              {draft.entryType === "spending" && <TripCategoryChoice categories={categories} value={draft.categoryId}
                onChange={(categoryId) => edit({ categoryId }, [row])} />}
              {draft.entryType === "settlement" && <PersonPicker tripId={tripId} label="Paid to" value={draft.counterpartyId}
                onChange={(counterpartyId) => edit({ counterpartyId }, [row])} />}
              {usesWallet(draft.entryType) && <>
                <Choice label={draft.entryType === "funding_in" ? "Wallet topped up" : "From wallet"} value={draft.walletId || ""}
                  options={[...(draft.entryType === "funding_out" ? [{ label: "No wallet", value: "" }] : []),
                    ...(wallets.data || []).map((w: any) => ({ label: `${w.name} · ${w.currency}`, value: w.id, color: w.color }))]}
                  onChange={(walletId) => edit({ walletId }, [row])} />
                {!!draft.walletId && walletCurrency(draft.walletId) !== base && <Input
                  label={`Amount in ${walletCurrency(draft.walletId)}`} keyboardType="decimal-pad" value={draft.walletAmount || ""}
                  onChangeText={(walletAmount: string) => edit({ walletAmount }, [row])} />}
              </>}
            </>}
          </Card>
        );
      })}
      {result.data && result.data.total > 30 && <View style={styles.row}>
        <Button secondary title="Previous" disabled={!offset || result.loading} onPress={() => setOffset(offset - 30)} />
        <Button secondary title="Next" disabled={offset + 30 >= result.data.total || result.loading} onPress={() => setOffset(offset + 30)} />
      </View>}
    </Screen>
  );
}
