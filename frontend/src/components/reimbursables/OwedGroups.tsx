"use client";

import { useState } from "react";
import { ChevronDown, User } from "lucide-react";
import { clearTransactionsReimbursable, setTransactionsReimbursable } from "@/app/actions/reimbursables";
import { Checkbox } from "@/components/ui/Checkbox";
import { TransactionAvatar } from "@/components/ui/CategoryIcon";
import { RowMenu } from "@/components/ui/RowMenu";
import { formatCurrency } from "@/components/analytics/parts";
import { formatDay } from "@/lib/dates";
import { ENTRY_TYPE, REIMBURSEMENTS } from "@/lib/glossary";
import { entryTitle, owedByKey, withoutPerson, type OwedGroup, type ReimbursableShare, type ReimbursementOverview } from "@/lib/reimbursables";
import { Initial } from "./OwedByField";
import { ReimbursableEditor } from "./ReimbursableEditor";
import { PaidBackForm } from "./PaidBackForm";

/** An owed item; one owed by several people shows in each person's group with what they have left (share). */
export type OwedRow = ReimbursementOverview["owed"][number] & { share?: ReimbursableShare };

const EPSILON = 0.005;
const THIS_YEAR = String(new Date().getFullYear());
/** "12 Dec", with the year when it isn't this year's. */
export const shortDay = (date: string) => formatDay(date, !date.startsWith(THIS_YEAR));
export const itemCount = (count: number) => (count === 1 ? "1 item" : `${count} items`);

/**
 * What is owed, by who owes it (Owed by): a header row per person (initial,
 * name, total, items, since when) that opens to one line per item, with a
 * checkbox for the bulk bar, and Reimbursed by… / Assign… / Mark resolved /
 * Edit… in the row's menu. A person's header has Rename… in its menu. Items with no one are under Not assigned, last.
 * Clicking an item shows its details (bank text, note, repayments so far).
 */
export function OwedGroups({
  groups,
  selected,
  onSelect,
  onResolve,
  onReimbursedBy,
  onAssign,
  onRename,
  onChanged,
}: {
  groups: Array<OwedGroup<OwedRow>>;
  selected: Set<string>;
  onSelect: (ids: string[], on: boolean) => void;
  onResolve: (ids: string[]) => void;
  onReimbursedBy: (row: OwedRow) => void;
  /** Sets who owes these items. */
  onAssign: (rows: OwedRow[]) => void;
  /** Renames a person on every entry they owe. */
  onRename: (person: string) => void;
  onChanged: (message: string) => Promise<void>;
}) {
  // Open by default while there are few people; the choice sticks per person.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const openByDefault = groups.length <= 3;
  return (
    <div className="flex flex-col gap-3">
      {groups.map((group) => {
        const open = toggled[group.key] ?? openByDefault;
        const ids = group.items.map((item) => item.id);
        const picked = ids.filter((id) => selected.has(id)).length;
        const name = group.person ?? REIMBURSEMENTS.unassigned;
        return (
          <div key={group.key} className="overflow-hidden rounded-xl border border-stroke bg-white shadow-card dark:border-stroke-dark dark:bg-gray-dark">
            <div className="flex items-center gap-3 px-4 py-3">
              <Checkbox
                checked={picked === ids.length}
                indeterminate={picked > 0 && picked < ids.length}
                onChange={(on) => onSelect(ids, on)}
                aria-label={`Select everything owed by ${name}`}
              />
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setToggled((previous) => ({ ...previous, [group.key]: !open }))}
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
              >
                {group.person ? (
                  <Initial name={group.person} size="md" />
                ) : (
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-dashed border-dark-5/50 text-dark-5 dark:border-dark-6/50 dark:text-dark-6">
                    <User className="size-4" />
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className={`block truncate font-semibold ${group.person ? "text-dark dark:text-white" : "text-dark-5 dark:text-dark-6"}`}>{name}</span>
                  <span className="block text-xs text-dark-5 dark:text-dark-6">
                    {itemCount(group.items.length)} · since {shortDay(group.since)}
                  </span>
                </span>
                <span className="figure shrink-0 text-base text-dark dark:text-white">{formatCurrency(group.total)}</span>
                <ChevronDown className={`size-4 shrink-0 text-dark-5 transition-transform dark:text-dark-6 ${open ? "rotate-180" : ""}`} />
              </button>
              {group.person ? (
                <RowMenu label={`Actions for ${group.person}`} items={[{ label: REIMBURSEMENTS.rename, onSelect: () => onRename(group.person as string) }]} />
              ) : null}
            </div>
            {open ? (
              <ul className="divide-y divide-stroke border-t border-stroke dark:divide-dark-3 dark:border-dark-3">
                {group.items.map((row) => (
                  <OwedItem
                    key={row.id}
                    row={row}
                    person={group.person}
                    selected={selected.has(row.id)}
                    onSelect={(on) => onSelect([row.id], on)}
                    onResolve={() => onResolve([row.id])}
                    onReimbursedBy={() => onReimbursedBy(row)}
                    onAssign={() => onAssign([row])}
                    onChanged={onChanged}
                  />
                ))}
              </ul>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function OwedItem({
  row,
  person,
  selected,
  onSelect,
  onResolve,
  onReimbursedBy,
  onAssign,
  onChanged,
}: {
  row: OwedRow;
  person: string | null;
  selected: boolean;
  onSelect: (on: boolean) => void;
  onResolve: () => void;
  onReimbursedBy: () => void;
  onAssign: () => void;
  onChanged: (message: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [paying, setPaying] = useState(false);
  const fullTitle = entryTitle(row);
  const title = withoutPerson(row.label || row.description, person);
  const partOf = Math.abs(row.outstanding - row.amountOut) > EPSILON;
  // A note that only repeats the name (from before Owed by) says nothing more.
  const showNote = !!row.note && owedByKey(row.note) !== owedByKey(row.owedBy);
  const several = (row.shares?.length ?? 0) > 1;
  return (
    <li data-owed-row className={selected ? "bg-primary/5" : ""}>
      <div className="flex items-center gap-3 px-4 py-2">
        <Checkbox checked={selected} onChange={onSelect} aria-label={`Select ${fullTitle}`} />
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
          title={fullTitle}
        >
          <TransactionAvatar transaction={row} size={28} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm text-dark dark:text-white">{title}</span>
            <span className="block text-xs text-dark-5 dark:text-dark-6 sm:hidden">{shortDay(row.date)}</span>
          </span>
          <span className="hidden w-24 shrink-0 text-right text-xs text-dark-5 dark:text-dark-6 sm:block">{shortDay(row.date)}</span>
          <span className="hidden w-24 shrink-0 text-right text-xs text-dark-5 dark:text-dark-6 sm:block">
            {partOf ? `of ${formatCurrency(row.amountOut)}` : ""}
          </span>
          <span className="w-20 shrink-0 text-right">
            <span className="figure block text-sm text-dark dark:text-white">{formatCurrency(row.outstanding)}</span>
            {partOf ? <span className="block text-xs text-dark-5 dark:text-dark-6 sm:hidden">of {formatCurrency(row.amountOut)}</span> : null}
          </span>
        </button>
        <RowMenu
          label={`Actions for ${fullTitle}`}
          items={[
            {
              label: `${REIMBURSEMENTS.paidBack}…`,
              onSelect: () => {
                setOpen(true);
                setEditing(false);
                setPaying(true);
              },
            },
            { label: ENTRY_TYPE.reimbursedBy, onSelect: onReimbursedBy },
            // Several people: who owes what is changed with Edit….
            ...(several ? [] : [{ label: REIMBURSEMENTS.assign, onSelect: onAssign }]),
            { label: "Mark resolved", onSelect: onResolve },
            {
              label: "Edit…",
              onSelect: () => {
                setOpen(true);
                setEditing(true);
              },
            },
          ]}
        />
      </div>
      {open ? (
        <div className="space-y-1 pb-3 pl-[4.25rem] pr-4 text-xs text-dark-5 dark:text-dark-6">
          {row.label && row.label !== row.description ? <p className="break-words">{row.description}</p> : null}
          <p>
            {formatDay(row.date)} · {formatCurrency(row.owed)} owed
            {Math.abs(row.owed - row.amountOut) > EPSILON ? ` of ${formatCurrency(row.amountOut)} spent` : ""}
          </p>
          {several
            ? row.shares?.map((share) => (
                <p key={share.id ?? share.name} data-share-line className={share.name === row.share?.name ? "text-dark dark:text-white" : ""}>
                  {share.name ?? REIMBURSEMENTS.unassigned}: {formatCurrency(share.owed)} owed · {formatCurrency(share.repaid ?? 0)} repaid ·{" "}
                  {formatCurrency(share.left ?? share.owed)} left
                </p>
              ))
            : null}
          {showNote ? <p className="break-words">Note: {row.note}</p> : null}
          {row.links.map((link) => (
            <p key={link.transactionId}>
              Repaid {formatCurrency(link.amount)} by {link.label || link.description} · {shortDay(link.date)}
            </p>
          ))}
          {paying ? (
            <div className="max-w-xl pt-2">
              <PaidBackForm
                transactionId={row.id}
                person={person}
                onCancel={() => setPaying(false)}
                onDone={async (message) => {
                  setPaying(false);
                  await onChanged(message);
                }}
              />
            </div>
          ) : null}
          {editing ? (
            <div className="max-w-md pt-2 text-dark dark:text-white">
              <ReimbursableEditor
                current={{ owed: row.owed, note: row.note, owedBy: row.owedBy, shares: row.shares }}
                amountOut={row.amountOut}
                onCancel={() => setEditing(false)}
                onSave={async (input) => {
                  await setTransactionsReimbursable({ ids: [row.id], ...input });
                  setEditing(false);
                  await onChanged("Saved.");
                }}
                onClear={async () => {
                  await clearTransactionsReimbursable([row.id]);
                  await onChanged(`${fullTitle} is no longer reimbursable.`);
                }}
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
