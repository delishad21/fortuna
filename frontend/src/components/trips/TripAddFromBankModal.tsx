"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Search, X } from "lucide-react";
import { getAccounts } from "@/app/actions/accounts";
import type { Category } from "@/app/actions/categories";
import {
  getSourceTransactionCandidates,
  type SourceTransactionCandidate,
  type Trip,
  type TripFundingOutInput,
  type Wallet,
} from "@/app/actions/trips";
import type { TripParticipant } from "@/app/actions/tripSharing";
import { formatDay } from "@/components/analytics/parts";
import {
  TripFundingOutDestinationFields,
  type FundingOutDestinationType,
} from "@/components/trips/TripFundingOutDestinationFields";
import { TripPeoplePicker } from "@/components/trips/TripPeoplePicker";
import { Button } from "@/components/ui/Button";
import { CategorySelect } from "@/components/ui/CategorySelect";
import { Checkbox } from "@/components/ui/Checkbox";
import { DatePicker } from "@/components/ui/DatePicker";
import { NewCategoryModal, withCategory } from "@/components/ui/NewCategoryModal";
import { NumberInput } from "@/components/ui/NumberInput";
import { Select } from "@/components/ui/Select";
import { TextInput } from "@/components/ui/TextInput";
import { addEntriesFromSourceTransactions } from "@/lib/tripMutations";
import {
  TRIP_BANK_ENTRY_TYPES,
  applyBulkToRow,
  bankDirection,
  buildAddFromBankPayload,
  defaultBankRowDraft,
  entryTypesFor,
  tripCategoryOptions,
  type BankRowDraft,
  type TripBankEntryType,
} from "@/lib/tripBank";
import { cn } from "@/lib/utils";

export type { TripBankEntryType } from "@/lib/tripBank";

const PAGE = 100;
const fieldLabel = "mb-1 block text-xs font-semibold uppercase tracking-wide text-dark-5 dark:text-dark-6";

type Direction = "all" | "in" | "out";

interface FundingOutForm {
  destinationType: FundingOutDestinationType;
  destinationTripId: string;
  destinationWalletId: string;
  destinationCurrency: string;
  inputMode: "amount" | "fxRate";
  destinationAmount: string;
  fxRate: string;
  feeAmount: string;
  feeCurrency: string;
}

const emptyFundingOut = (currency: string): FundingOutForm => ({
  destinationType: "bank",
  destinationTripId: "",
  destinationWalletId: "",
  destinationCurrency: currency,
  inputMode: "amount",
  destinationAmount: "",
  fxRate: "",
  feeAmount: "",
  feeCurrency: currency,
});

const fundingOutInput = (form: FundingOutForm, baseCurrency: string): TripFundingOutInput => ({
  destinationType: form.destinationType,
  destinationTripId: form.destinationType === "trip" ? form.destinationTripId || null : null,
  destinationWalletId:
    form.destinationType === "wallet" || form.destinationType === "trip" ? form.destinationWalletId || null : null,
  destinationCurrency: form.destinationCurrency || null,
  destinationAmount: form.inputMode === "amount" ? Number(form.destinationAmount || 0) || null : null,
  fxRate: form.inputMode === "fxRate" ? Number(form.fxRate || 0) || null : null,
  feeAmount: Number(form.feeAmount || 0) || null,
  feeCurrency: form.feeCurrency || baseCurrency,
});

const isoDay = (value?: string | null) => (value ? String(value).slice(0, 10) : "");
const money = (value: number, currency: string) =>
  new Intl.NumberFormat("en-SG", { style: "currency", currency, maximumFractionDigits: 2 }).format(value);

interface TripAddFromBankModalProps {
  isOpen: boolean;
  onClose: () => void;
  trip: Pick<Trip, "id" | "name" | "baseCurrency" | "startDate" | "endDate">;
  categories: Category[];
  /** A category made from a row's picker; the screen adds it to its list. */
  onCategoryCreated: (category: Category) => void;
  participants: TripParticipant[];
  onAddPerson?: (name: string) => Promise<TripParticipant>;
  wallets: Wallet[];
  availableTrips: Pick<Trip, "id" | "name">[];
  currencyOptions: { value: string; label: string }[];
  /** After rows were added, with how many. */
  onAdded: (created: number) => void | Promise<void>;
}

/**
 * Bank transactions into a trip, as a review table: each row gets its own
 * trip entry type and category (or the person a settlement paid), with bulk
 * changes for the selected rows. Lists the trip's dates by default, and shows
 * rows already in this trip or another one instead of hiding them.
 */
export function TripAddFromBankModal(props: TripAddFromBankModalProps) {
  if (!props.isOpen) return null;
  return <AddFromBank {...props} />;
}

function AddFromBank({
  onClose,
  trip,
  categories,
  onCategoryCreated,
  participants,
  onAddPerson,
  wallets,
  availableTrips,
  currencyOptions,
  onAdded,
}: TripAddFromBankModalProps) {
  const base = trip.baseCurrency.toUpperCase();
  const tripFrom = isoDay(trip.startDate);
  const tripTo = isoDay(trip.endDate) || "";
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [dateFrom, setDateFrom] = useState(tripFrom);
  const [dateTo, setDateTo] = useState(tripTo);
  const [accountId, setAccountId] = useState("");
  const [direction, setDirection] = useState<Direction>("all");
  const [accounts, setAccounts] = useState<Array<{ id: string; name: string }>>([]);
  const [rows, setRows] = useState<SourceTransactionCandidate[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Selected rows keep their data, so a selection survives a filter change.
  const [selected, setSelected] = useState<Map<string, SourceTransactionCandidate>>(new Map());
  const [drafts, setDrafts] = useState<Map<string, BankRowDraft>>(new Map());
  const [fundingOut, setFundingOut] = useState(() => emptyFundingOut(base));
  const [bulkType, setBulkType] = useState("");
  const [newCategoryFor, setNewCategoryFor] = useState<string | null | undefined>(undefined);
  const [localCategories, setLocalCategories] = useState(categories);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  useEffect(() => setLocalCategories((current) => categories.reduce(withCategory, current)), [categories]);
  const pickable = useMemo(() => tripCategoryOptions(localCategories), [localCategories]);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    getAccounts()
      .then((list) => setAccounts(list.map((account) => ({ id: account.id, name: account.name }))))
      .catch(() => setAccounts([]));
  }, []);

  const load = useCallback(
    async (offset: number) => {
      const current = ++requestId.current;
      setLoading(true);
      setLoadError(null);
      try {
        const result = await getSourceTransactionCandidates(trip.id, {
          search: query || undefined,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          accountId: accountId || undefined,
          direction: direction === "all" ? undefined : direction,
          includeUsed: true,
          limit: PAGE,
          offset,
        });
        if (current !== requestId.current) return;
        setRows((previous) => (offset === 0 ? result.transactions : [...previous, ...result.transactions]));
        setTotal(result.total);
      } catch (err) {
        if (current !== requestId.current) return;
        setLoadError(err instanceof Error ? err.message : "Could not load bank transactions.");
      } finally {
        if (current === requestId.current) setLoading(false);
      }
    },
    [trip.id, query, dateFrom, dateTo, accountId, direction],
  );

  useEffect(() => {
    void load(0);
  }, [load]);

  const draftOf = useCallback(
    (row: SourceTransactionCandidate) => drafts.get(row.id) ?? defaultBankRowDraft(row, pickable),
    [drafts, pickable],
  );
  const canAdd = (row: SourceTransactionCandidate) =>
    !row.usedBy && (row.currency ?? base).toUpperCase() === base;

  const toggle = (row: SourceTransactionCandidate, on?: boolean) =>
    setSelected((previous) => {
      const next = new Map(previous);
      if (on ?? !next.has(row.id)) next.set(row.id, row);
      else next.delete(row.id);
      return next;
    });

  // Changing a row selects it, as in staged review.
  const editRow = (row: SourceTransactionCandidate, change: Partial<BankRowDraft>) => {
    setDrafts((previous) => new Map(previous).set(row.id, { ...draftOf(row), ...change }));
    if (canAdd(row)) toggle(row, true);
  };

  const addable = rows.filter(canAdd);
  const visibleSelected = addable.filter((row) => selected.has(row.id)).length;
  const selectedRows = Array.from(selected.values());

  const applyBulk = (change: Partial<BankRowDraft>) =>
    setDrafts((previous) => {
      const next = new Map(previous);
      for (const row of selectedRows) next.set(row.id, applyBulkToRow(row, draftOf(row), change));
      return next;
    });

  const selectedDrafts = selectedRows.map((row) => draftOf(row));
  const anyFundingOut = selectedDrafts.some((draft) => draft.entryType === "funding_out");
  const totals = selectedRows.reduce(
    (sum, row) => ({
      out: sum.out + Number(row.amountOut || 0),
      in: sum.in + Number(row.amountIn || 0),
    }),
    { out: 0, in: 0 },
  );

  const submit = async () => {
    setError(null);
    const built = buildAddFromBankPayload(
      selectedRows.map((row) => ({ candidate: row, draft: draftOf(row), label: row.label || row.description })),
      fundingOutInput(fundingOut, base),
    );
    if (!built.ok) return setError(built.error);
    setBusy(true);
    try {
      const result = await addEntriesFromSourceTransactions(trip.id, built.payload);
      await onAdded(result.created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the selected transactions.");
    } finally {
      setBusy(false);
    }
  };

  const filtered = Boolean(query || accountId || direction !== "all" || dateFrom !== tripFrom || dateTo !== tripTo);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 dark:bg-black/70" onClick={onClose}>
      <div
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-stroke bg-white shadow-card-2 dark:border-dark-3 dark:bg-dark-2"
      >
        <div className="flex items-start justify-between gap-4 border-b border-stroke px-6 py-4 dark:border-dark-3">
          <div>
            <h3 className="text-lg font-semibold text-dark dark:text-white">Add from bank</h3>
            <p className="text-sm text-dark-5 dark:text-dark-6">
              Each transaction keeps its category in your main ledger; the type and trip category here are for {trip.name} only.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1.5 text-dark-5 hover:bg-gray-2 dark:text-dark-6 dark:hover:bg-dark-3"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid gap-3 border-b border-stroke px-6 py-3 dark:border-dark-3 md:grid-cols-[minmax(0,1.4fr)_auto_minmax(0,1fr)_auto]">
          <TextInput
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search description or label"
            leftIcon={<Search className="h-4 w-4" />}
            aria-label="Search bank transactions"
          />
          <div className="flex items-center gap-2">
            <DatePicker variant="field" value={dateFrom} onChange={setDateFrom} className="w-36" />
            <span className="text-sm text-dark-5 dark:text-dark-6">to</span>
            <DatePicker variant="field" value={dateTo} onChange={setDateTo} className="w-36" />
          </div>
          <Select
            value={accountId}
            onChange={setAccountId}
            options={[{ value: "", label: "All accounts" }, ...accounts.map((account) => ({ value: account.id, label: account.name }))]}
            className="w-full"
            buttonClassName="w-full"
          />
          <Select
            value={direction}
            onChange={(value) => setDirection(value as Direction)}
            options={[
              { value: "all", label: "In and out" },
              { value: "out", label: "Money out" },
              { value: "in", label: "Money in" },
            ]}
            className="w-full md:w-40"
            buttonClassName="w-full"
          />
        </div>
        {filtered ? (
          <div className="flex items-center gap-3 px-6 pt-2 text-xs text-dark-5 dark:text-dark-6">
            <span>{dateFrom === tripFrom && dateTo === tripTo ? "Trip dates" : "Custom dates"}</span>
            <button
              type="button"
              className="font-medium text-primary hover:underline"
              onClick={() => {
                setSearch("");
                setAccountId("");
                setDirection("all");
                setDateFrom(tripFrom);
                setDateTo(tripTo);
              }}
            >
              Reset filters
            </button>
          </div>
        ) : null}

        {selected.size > 0 ? (
          <div className="flex flex-wrap items-center gap-3 border-b border-stroke bg-gray-1 px-6 py-2.5 dark:border-dark-3 dark:bg-dark">
            <span className="text-sm font-medium text-dark dark:text-white">{selected.size} selected</span>
            <Select
              value={bulkType}
              onChange={(value) => {
                setBulkType("");
                if (value) applyBulk({ entryType: value as TripBankEntryType });
              }}
              placeholder="Set type"
              options={[{ value: "", label: "Set type" }, ...TRIP_BANK_ENTRY_TYPES.map((option) => ({ value: option.value, label: option.label }))]}
              size="sm"
              className="w-40"
              buttonClassName="w-full"
            />
            <div className="h-9 w-48 rounded-lg border border-stroke bg-white dark:border-dark-3 dark:bg-dark-2">
              <CategorySelect
                value=""
                categories={pickable}
                onChange={(categoryId) => applyBulk({ categoryId })}
                onAddClick={() => setNewCategoryFor(null)}
                emptyLabel="Set trip category"
                excludeReserved
                triggerProps={{ className: "h-full rounded-lg border-0 bg-transparent px-3 py-0 text-xs hover:bg-transparent dark:hover:bg-transparent" }}
              />
            </div>
            <span className="text-xs text-dark-5 dark:text-dark-6">
              A type that doesn&apos;t fit a row&apos;s money in or out leaves that row as it is. Categories apply to spending.
            </span>
            <button
              type="button"
              className="ml-auto text-sm font-medium text-primary hover:underline"
              onClick={() => setSelected(new Map())}
            >
              Clear selection
            </button>
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full min-w-[860px] table-fixed text-sm">
            <thead className="sticky top-0 z-10 bg-gray-1 dark:bg-dark-2">
              <tr className="border-b border-stroke text-left dark:border-dark-3">
                <th className="w-12 px-4 py-3">
                  <Checkbox
                    checked={addable.length > 0 && visibleSelected === addable.length}
                    indeterminate={visibleSelected > 0 && visibleSelected < addable.length}
                    disabled={addable.length === 0}
                    onChange={(checked) => addable.forEach((row) => toggle(row, checked))}
                  />
                </th>
                <th className="w-24 px-2 py-3 font-medium text-dark dark:text-white">Date</th>
                <th className="px-2 py-3 font-medium text-dark dark:text-white">Description</th>
                <th className="w-32 px-2 py-3 text-right font-medium text-dark dark:text-white">Amount</th>
                <th className="w-40 px-2 py-3 font-medium text-dark dark:text-white">Trip type</th>
                <th className="w-52 px-2 py-3 font-medium text-dark dark:text-white">Trip category</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const draft = draftOf(row);
                const rowDirection = bankDirection(row);
                const amount = Number(rowDirection === "out" ? row.amountOut : row.amountIn) || 0;
                const isSelected = selected.has(row.id);
                const addableRow = canAdd(row);
                const foreign = (row.currency ?? base).toUpperCase() !== base;
                return (
                  <tr
                    key={row.id}
                    className={cn(
                      "border-b border-stroke align-middle dark:border-dark-3",
                      isSelected && "bg-primary/[0.04] dark:bg-primary/[0.08]",
                      !addableRow && "text-dark-5 dark:text-dark-6",
                    )}
                  >
                    <td className="px-4 py-2">
                      <Checkbox checked={isSelected} disabled={!addableRow} onChange={() => toggle(row)} />
                    </td>
                    <td className="px-2 py-2 tabular-nums">{formatDay(row.date, "d MMM yy")}</td>
                    <td className="px-2 py-2">
                      <div className={cn("truncate font-medium", addableRow ? "text-dark dark:text-white" : "")}>
                        {row.label || row.description}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-dark-5 dark:text-dark-6">
                        {row.label ? <span className="truncate">{row.description}</span> : null}
                        {row.account ? (
                          <span className="inline-flex items-center gap-1">
                            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: row.account.color }} />
                            {row.account.name}
                          </span>
                        ) : row.accountIdentifier ? (
                          <span>{row.accountIdentifier}</span>
                        ) : null}
                        {row.category ? <span>Ledger: {row.category.name}</span> : null}
                        {row.usedBy ? (
                          <span className="rounded bg-gray-2 px-1.5 py-px text-[11px] text-dark dark:bg-dark-3 dark:text-white">
                            {row.usedBy.thisTrip ? "In this trip" : `In ${row.usedBy.tripName}`}
                          </span>
                        ) : null}
                        {foreign ? (
                          <span className="rounded bg-amber-500/10 px-1.5 py-px text-[11px] text-amber-700 dark:text-amber-300">
                            In {row.currency}: add it as a manual entry
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className={cn("px-2 py-2 text-right font-medium tabular-nums", rowDirection === "in" ? "text-green" : "text-red")}>
                      {rowDirection === "in" ? "+" : "−"}
                      {money(amount, (row.currency ?? base).toUpperCase())}
                    </td>
                    <td className="px-2 py-2">
                      {addableRow ? (
                        <Select
                          value={draft.entryType}
                          onChange={(value) => editRow(row, { entryType: value as TripBankEntryType })}
                          options={entryTypesFor(rowDirection).map((option) => ({ value: option.value, label: option.label }))}
                          size="sm"
                          menuStrategy="fixed"
                          className="w-full"
                          buttonClassName="w-full"
                        />
                      ) : null}
                    </td>
                    <td className="px-2 py-2">
                      {!addableRow ? null : draft.entryType === "spending" ? (
                        <div className="h-9 rounded-lg border border-stroke dark:border-dark-3">
                          <CategorySelect
                            value={draft.categoryId}
                            categories={pickable}
                            onChange={(categoryId) => editRow(row, { categoryId })}
                            onAddClick={() => setNewCategoryFor(row.id)}
                            emptyLabel="No category"
                            excludeReserved
                            triggerProps={{ className: "h-full rounded-lg border-0 bg-transparent px-3 py-0 text-xs hover:bg-transparent dark:hover:bg-transparent" }}
                          />
                        </div>
                      ) : draft.entryType === "settlement" ? (
                        <TripPeoplePicker
                          value={draft.counterpartyId}
                          onChange={(counterpartyId) => editRow(row, { counterpartyId })}
                          participants={participants}
                          onAddPerson={onAddPerson}
                          placeholder="Paid to…"
                        />
                      ) : (
                        <span className="text-xs text-dark-5 dark:text-dark-6">
                          {draft.entryType === "funding_out" ? "Destination below" : "Pays back trip spending"}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {loading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
            </div>
          ) : loadError ? (
            <div className="flex flex-col items-center gap-2 py-8 text-sm text-red">
              {loadError}
              <Button variant="secondary" size="sm" onClick={() => void load(0)}>
                Try again
              </Button>
            </div>
          ) : rows.length === 0 ? (
            <p className="py-10 text-center text-sm text-dark-5 dark:text-dark-6">
              No bank transactions {dateFrom || dateTo ? "in these dates" : ""} match. Widen the dates or clear the search.
            </p>
          ) : rows.length < total ? (
            <div className="flex justify-center py-4">
              <Button variant="secondary" size="sm" onClick={() => void load(rows.length)}>
                Show more ({total - rows.length} left)
              </Button>
            </div>
          ) : null}
        </div>

        {anyFundingOut ? (
          <div className="space-y-3 border-t border-stroke px-6 py-4 dark:border-dark-3">
            <p className="text-sm font-medium text-dark dark:text-white">Where the funding-out rows went</p>
            <TripFundingOutDestinationFields
              value={fundingOut}
              onChange={(patch) => setFundingOut((previous) => ({ ...previous, ...patch }))}
              wallets={wallets}
              availableTrips={availableTrips}
              currencyOptions={currencyOptions}
              baseCurrency={base}
            />
            {fundingOut.destinationType !== "bank" ? (
              <div className="grid gap-3 md:grid-cols-4">
                <div>
                  <label className={fieldLabel}>Amount by</label>
                  <Select
                    value={fundingOut.inputMode}
                    onChange={(value) => setFundingOut((previous) => ({ ...previous, inputMode: value as FundingOutForm["inputMode"] }))}
                    options={[
                      { value: "amount", label: "Amount received" },
                      { value: "fxRate", label: "Rate" },
                    ]}
                    className="w-full"
                    buttonClassName="w-full"
                    menuPlacement="up"
                  />
                </div>
                <div>
                  <label className={fieldLabel}>{fundingOut.inputMode === "amount" ? "Amount received" : "Rate"}</label>
                  <NumberInput
                    value={fundingOut.inputMode === "amount" ? fundingOut.destinationAmount : fundingOut.fxRate}
                    onChange={(event) =>
                      setFundingOut((previous) => ({
                        ...previous,
                        [previous.inputMode === "amount" ? "destinationAmount" : "fxRate"]: event.target.value,
                      }))
                    }
                    placeholder={fundingOut.inputMode === "amount" ? "0.00" : "1.00"}
                  />
                </div>
                <div>
                  <label className={fieldLabel}>Fee</label>
                  <NumberInput
                    value={fundingOut.feeAmount}
                    onChange={(event) => setFundingOut((previous) => ({ ...previous, feeAmount: event.target.value }))}
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <label className={fieldLabel}>Fee currency</label>
                  <Select
                    value={fundingOut.feeCurrency}
                    onChange={(value) => setFundingOut((previous) => ({ ...previous, feeCurrency: value }))}
                    options={currencyOptions}
                    className="w-full"
                    buttonClassName="w-full"
                    menuPlacement="up"
                  />
                </div>
              </div>
            ) : (
              <p className="text-xs text-dark-5 dark:text-dark-6">Each row is linked to its own bank credit.</p>
            )}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3 border-t border-stroke px-6 py-4 dark:border-dark-3">
          <div className="text-sm text-dark-5 dark:text-dark-6">
            {selected.size === 0 ? (
              `${total} transaction${total === 1 ? "" : "s"}`
            ) : (
              <>
                {selected.size} selected
                {totals.out > 0 ? <span className="ml-2 text-red">−{money(totals.out, base)}</span> : null}
                {totals.in > 0 ? <span className="ml-2 text-green">+{money(totals.in, base)}</span> : null}
              </>
            )}
          </div>
          {error ? <p className="text-sm text-red">{error}</p> : null}
          <div className="ml-auto flex gap-3">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submit()} disabled={busy || selected.size === 0}>
              {busy ? "Adding…" : selected.size ? `Add ${selected.size} to trip` : "Add to trip"}
            </Button>
          </div>
        </div>
      </div>

      <NewCategoryModal
        isOpen={newCategoryFor !== undefined}
        onClose={() => setNewCategoryFor(undefined)}
        onCreated={(category) => {
          setLocalCategories((current) => withCategory(current, category));
          onCategoryCreated(category);
          if (newCategoryFor === null) applyBulk({ categoryId: category.id });
          else {
            const row = rows.find((item) => item.id === newCategoryFor);
            if (row) editRow(row, { categoryId: category.id });
          }
        }}
        onError={setError}
      />
    </div>
  );
}
