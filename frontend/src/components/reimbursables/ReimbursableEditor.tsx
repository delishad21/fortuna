"use client";

import { useId, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { formatCurrency } from "@/components/analytics/parts";
import {
  amountForSlider,
  cleanOwedBy,
  owedByKey,
  owedBySuggestions,
  parseAmount,
  percentLabel,
  percentOf,
  reimbursementInput,
  rowsFromFlag,
  sharesFromRows,
  sharesProblem,
  sharesTotals,
  splitEvenly,
  OWED_BY_MAX,
  type OwedByName,
  type PersonRow,
  type ReimbursableFlag,
  type ReimbursableInput,
} from "@/lib/reimbursables";
import { FieldLabel, Initial, OwedByField, fieldClass, loadOwedByNames, useOwedByNames } from "./OwedByField";

/**
 * Marks an expense reimbursable, or edits it: who owes it, one row per person
 * (a name with the names used before, an amount and a slider for their
 * percentage of the expense, linked both ways), Split evenly, what is left
 * unassigned, and a note. One row with no name is reimbursable without
 * saying who. For several entries at once (count > 1) it is one person and
 * an amount per entry, and an empty Owed by leaves each as it is.
 */
export function ReimbursableEditor({ current, amountOut, count = 1, disabled, onSave, onClear, onCancel }: {
  current?: ReimbursableFlag | null;
  amountOut?: number;
  count?: number;
  disabled?: boolean;
  onSave: (input: ReimbursableInput) => Promise<void>;
  onClear?: () => Promise<void>;
  onCancel?: () => void;
}) {
  if (count > 1 || !(amountOut && amountOut > 0))
    return <BulkEditor current={current} amountOut={amountOut} count={count} disabled={disabled} onSave={onSave} onClear={onClear} onCancel={onCancel} />;
  return <SharesEditor current={current} amountOut={amountOut} disabled={disabled} onSave={onSave} onClear={onClear} onCancel={onCancel} />;
}

type EditorProps = Parameters<typeof ReimbursableEditor>[0];

function SharesEditor({ current, amountOut, disabled, onSave, onClear, onCancel }: EditorProps & { amountOut: number }) {
  const id = useId();
  const nextKey = useRef(0);
  const key = () => `p${(nextKey.current += 1)}`;
  const [rows, setRows] = useState<PersonRow[]>(() => rowsFromFlag(current, amountOut, key));
  const [note, setNote] = useState(current?.note || "");
  const [focused, setFocused] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const names = useOwedByNames();
  const totals = sharesTotals(rows, amountOut);

  const update = (index: number, patch: Partial<PersonRow>) =>
    setRows((previous) => previous.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  const addPerson = () =>
    setRows((previous) => [...previous, { key: key(), name: "", amount: sharesTotals(previous, amountOut).unassigned > 0 ? sharesTotals(previous, amountOut).unassigned.toFixed(2) : "" }]);
  const removePerson = (index: number) => setRows((previous) => previous.filter((_, at) => at !== index));
  const evenly = (withMe: boolean) => {
    const parts = splitEvenly(amountOut, rows.length, withMe);
    setRows((previous) => previous.map((row, index) => ({ ...row, amount: parts[index] })));
  };

  const submit = async (clear = false) => {
    setSaving(true);
    setError("");
    try {
      if (clear) await onClear?.();
      else {
        await onSave({ shares: sharesFromRows(rows, amountOut), note: note.trim() || null });
        // New names are offered next time.
        void loadOwedByNames(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };
  const problem = sharesProblem(rows, amountOut);

  return (
    <div className="grid gap-3 text-sm" data-shares-editor>
      <div>
        <span className="mb-1 flex items-baseline justify-between gap-2">
          <span className="text-sm font-medium text-dark dark:text-white">Owed by</span>
          <span className="text-xs text-dark-5 dark:text-dark-6">of {formatCurrency(amountOut)}</span>
        </span>
        <ul className="grid gap-2">
          {rows.map((row, index) => (
            <PersonRowEditor
              key={row.key}
              id={`${id}-${row.key}`}
              row={row}
              index={index}
              rows={rows}
              total={amountOut}
              names={names}
              focused={focused === row.key}
              removable={rows.length > 1}
              onFocus={() => setFocused(row.key)}
              onBlur={() => setFocused((was) => (was === row.key ? null : was))}
              onChange={(patch) => update(index, patch)}
              onRemove={() => removePerson(index)}
              onSubmit={() => void submit()}
            />
          ))}
        </ul>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="secondary" leftIcon={<Plus className="size-4" />} onClick={addPerson} disabled={rows.length >= 30}>
          Add person
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => evenly(false)}>
          Split evenly
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => evenly(true)} title="You count as one of the people; your part stays unassigned">
          Split evenly with me
        </Button>
      </div>
      <p className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs" aria-live="polite" data-shares-totals>
        <span className="text-dark dark:text-white">
          Owed {formatCurrency(totals.assigned)}
        </span>
        {totals.over > 0 ? (
          <span className="text-red">{formatCurrency(totals.over)} more than the expense</span>
        ) : (
          <span className="text-dark-5 dark:text-dark-6">
            Left unassigned {formatCurrency(totals.unassigned)} · {percentLabel(percentOf(totals.unassigned, amountOut))}
          </span>
        )}
      </p>
      <div>
        <FieldLabel htmlFor={`${id}-note`}>Note</FieldLabel>
        <input id={`${id}-note`} className={fieldClass} maxLength={500} placeholder="What it was for" value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      {error && <p role="alert" className="text-red">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={disabled || saving || !!problem} title={problem || undefined} onClick={() => void submit()}>
          {current ? "Save" : "Mark reimbursable"}
        </Button>
        {onClear && <Button type="button" size="sm" variant="secondary" disabled={saving} onClick={() => void submit(true)}>Unmark</Button>}
        <Button type="button" size="sm" variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

/**
 * One person: their name (the names used before as chips while it has focus,
 * Enter takes the first), what they owe, and a slider for their percentage
 * of the expense. Moving the slider sets the amount (never past what the
 * others leave); typing an amount moves the slider.
 */
function PersonRowEditor({
  id,
  row,
  index,
  rows,
  total,
  names,
  focused,
  removable,
  onFocus,
  onBlur,
  onChange,
  onRemove,
  onSubmit,
}: {
  id: string;
  row: PersonRow;
  index: number;
  rows: PersonRow[];
  total: number;
  names: OwedByName[];
  focused: boolean;
  removable: boolean;
  onFocus: () => void;
  onBlur: () => void;
  onChange: (patch: Partial<PersonRow>) => void;
  onRemove: () => void;
  onSubmit: () => void;
}) {
  const amount = parseAmount(row.amount) ?? 0;
  const percent = percentOf(amount, total);
  const taken = new Set(rows.filter((_, at) => at !== index).map((other) => owedByKey(other.name)).filter(Boolean));
  const available = names.filter((entry) => !taken.has(owedByKey(entry.name)));
  const suggestions = owedBySuggestions(available, row.name, 5);
  const typed = owedByKey(row.name);
  const first = typed ? suggestions[0] : undefined;
  const label = cleanOwedBy(row.name) || `Person ${index + 1}`;
  return (
    <li className="rounded-lg border border-stroke p-2 dark:border-dark-3" data-person-row>
      <div className="flex items-center gap-2">
        {cleanOwedBy(row.name) ? <Initial name={row.name} /> : null}
        <input
          id={`${id}-name`}
          aria-label={`Name of person ${index + 1}`}
          className={`${fieldClass} min-w-0 flex-1`}
          value={row.name}
          maxLength={OWED_BY_MAX}
          placeholder={rows.length > 1 ? "Name" : "Who owes it? (optional)"}
          autoComplete="off"
          onFocus={onFocus}
          onBlur={() => setTimeout(onBlur, 150)}
          onChange={(event) => onChange({ name: event.target.value })}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (first) onChange({ name: first });
            else onSubmit();
          }}
        />
        <div className="relative w-24 shrink-0">
          <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-xs text-dark-5 dark:text-dark-6">$</span>
          <input
            id={`${id}-amount`}
            aria-label={`Amount ${label} owes`}
            className={`${fieldClass} pl-5 text-right tabular-nums`}
            inputMode="decimal"
            placeholder="0.00"
            value={row.amount}
            onChange={(event) => onChange({ amount: event.target.value })}
            onBlur={() => {
              const value = parseAmount(row.amount);
              if (value !== null) onChange({ amount: value.toFixed(2) });
            }}
          />
        </div>
        {removable ? (
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${label}`}
            className="flex size-8 shrink-0 items-center justify-center rounded-lg text-dark-5 hover:bg-gray-2 hover:text-dark dark:text-dark-6 dark:hover:bg-dark-3 dark:hover:text-white"
          >
            <X className="size-4" />
          </button>
        ) : null}
      </div>
      <div className="mt-2 flex items-center gap-3">
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={Math.round(percent)}
          aria-label={`Share of the expense for ${label}`}
          aria-valuetext={`${percentLabel(percent)}, ${formatCurrency(amount)}`}
          className="h-2 min-w-0 flex-1 cursor-pointer accent-primary"
          onChange={(event) => onChange({ amount: amountForSlider(rows, index, Number(event.target.value), total) })}
        />
        <span className="w-11 shrink-0 text-right text-xs tabular-nums text-dark-5 dark:text-dark-6">{percentLabel(percent)}</span>
      </div>
      {focused && suggestions.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Names used before">
          {suggestions.map((name) => (
            <button
              key={name}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onChange({ name })}
              className={`inline-flex h-7 max-w-full items-center gap-1.5 rounded-full border pl-1 pr-2.5 text-xs font-medium transition-colors ${
                name === first
                  ? "border-primary/60 text-dark hover:bg-primary/5 dark:text-white"
                  : "border-stroke text-dark hover:border-primary/60 hover:bg-primary/5 dark:border-dark-3 dark:text-white"
              }`}
            >
              <Initial name={name} />
              <span className="truncate">{name}</span>
            </button>
          ))}
        </div>
      ) : null}
    </li>
  );
}

/** Several entries at once: one person (or each keeps theirs) and an amount per entry. */
function BulkEditor({ current, amountOut, count = 1, disabled, onSave, onClear, onCancel }: EditorProps) {
  const id = useId();
  const [value, setValue] = useState(current && current.owed !== amountOut ? current.owed.toFixed(2) : "");
  const [note, setNote] = useState(current?.note || "");
  const [owedBy, setOwedBy] = useState(current?.owedBy || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const several = count > 1;
  const submit = async (clear = false) => {
    setSaving(true);
    setError("");
    try {
      if (clear) await onClear?.();
      else {
        await onSave(reimbursementInput(value, note, amountOut, { name: owedBy, keepWhenEmpty: several }));
        // A new name is offered next time.
        void loadOwedByNames(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="grid gap-3 text-sm">
      <OwedByField
        value={owedBy}
        onChange={setOwedBy}
        onSubmit={() => void submit()}
        placeholder={several ? "Who owes them?" : "Who owes it?"}
        hint={several ? "Left empty, each keeps who it's owed by." : undefined}
      />
      <div>
        <FieldLabel htmlFor={`${id}-amount`}>{several ? "Amount owed per expense" : "Amount owed"}</FieldLabel>
        <input id={`${id}-amount`} className={fieldClass} inputMode="decimal" placeholder="Full amount" value={value} onChange={(event) => setValue(event.target.value)} />
      </div>
      <div>
        <FieldLabel htmlFor={`${id}-note`}>Note</FieldLabel>
        <input id={`${id}-note`} className={fieldClass} maxLength={500} placeholder="What it was for" value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      {error && <p role="alert" className="text-red">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={disabled || saving} onClick={() => void submit()}>{current ? "Save" : "Mark reimbursable"}</Button>
        {onClear && <Button type="button" size="sm" variant="secondary" disabled={saving} onClick={() => void submit(true)}>Unmark</Button>}
        <Button type="button" size="sm" variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
