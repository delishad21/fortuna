"use client";

import { useEffect, useId, useState } from "react";
import { getOwedByNames } from "@/app/actions/reimbursables";
import { REIMBURSEMENTS } from "@/lib/glossary";
import { OWED_BY_MAX, initialOf, owedByKey, owedBySuggestions, type OwedByName } from "@/lib/reimbursables";

/** The names used so far, fetched once per page and shared by every field. */
let namesRequest: Promise<OwedByName[]> | null = null;
export const loadOwedByNames = (fresh = false) => {
  if (fresh || !namesRequest) namesRequest = getOwedByNames().catch(() => []);
  return namesRequest;
};

/** The names used so far (most recent first), loaded on first use. */
export function useOwedByNames() {
  const [names, setNames] = useState<OwedByName[]>([]);
  useEffect(() => {
    let live = true;
    void loadOwedByNames().then((list) => live && setNames(list));
    return () => {
      live = false;
    };
  }, []);
  return names;
}

export const fieldClass =
  "block h-10 w-full rounded-lg border border-stroke bg-white px-3 text-sm text-dark outline-none transition-colors placeholder:text-dark-5 hover:border-dark-4 focus:border-primary focus:ring-2 focus:ring-primary/30 dark:border-dark-3 dark:bg-dark-2 dark:text-white dark:placeholder:text-dark-6";

/** A field's label with a muted "Optional" on its right. */
export function FieldLabel({ htmlFor, children, optional = true }: { htmlFor: string; children: string; optional?: boolean }) {
  return (
    <span className="mb-1 flex items-baseline justify-between gap-2">
      <label htmlFor={htmlFor} className="text-sm font-medium text-dark dark:text-white">
        {children}
      </label>
      {optional ? <span className="text-xs text-dark-5 dark:text-dark-6">{REIMBURSEMENTS.optional}</span> : null}
    </span>
  );
}

/** A person's initial in a small circle. */
export function Initial({ name, size = "sm", active = false }: { name: string; size?: "xs" | "sm" | "md"; active?: boolean }) {
  const sizes = { xs: "size-4 text-[9px]", sm: "size-5 text-[10px]", md: "size-9 text-sm" };
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold ${sizes[size]} ${
        active ? "bg-primary text-white" : "bg-primary/10 text-primary dark:bg-primary/20"
      }`}
    >
      {initialOf(name)}
    </span>
  );
}

/** Who owes it, on a row's meta line: a small chip with the initial circle, the name and what is owed. */
export function PersonTag({ name, amount, className = "" }: { name: string; amount?: string; className?: string }) {
  return (
    <span
      className={`inline-flex h-[18px] max-w-[14rem] items-center gap-1 rounded-full bg-gray-2 pl-px pr-2 align-middle text-[11px] font-medium leading-none text-dark dark:bg-dark-3 dark:text-white ${className}`}
      title={`${REIMBURSEMENTS.owedBy} ${name}${amount ? ` · ${amount}` : ""}`}
    >
      <Initial name={name} size="xs" />
      <span className="truncate">{name}</span>
      {amount ? <span className="tabular-nums text-dark-5 dark:text-dark-6">{amount}</span> : null}
    </span>
  );
}

/**
 * The Owed by input: free text with the names used before as chips under it
 * (the most recent when empty, the matching ones while typing). Tapping a
 * chip fills it in; Enter takes the first match. Optional.
 */
export function OwedByField({
  value,
  onChange,
  onSubmit,
  names: given,
  placeholder = "Who owes it?",
  autoFocus,
  label = REIMBURSEMENTS.owedBy,
  hint,
  optional = true,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Enter with nothing left to complete. */
  onSubmit?: () => void;
  names?: OwedByName[];
  placeholder?: string;
  autoFocus?: boolean;
  label?: string;
  /** A line under the field (e.g. what leaving it empty does). */
  hint?: string;
  /** Shows "Optional" beside the label (default). */
  optional?: boolean;
}) {
  const id = useId();
  const loaded = useOwedByNames();
  const names = given ?? loaded;
  const typed = owedByKey(value);
  const exact = names.find((entry) => owedByKey(entry.name) === typed);
  const suggestions = owedBySuggestions(names, value);
  // While typing a new name, the first match is what Enter takes; when it starts
  // with what is typed, the rest shows faintly in the field (Tab or → takes it too).
  const first = typed && !exact ? suggestions[0] : undefined;
  const ghost = first && first.toLocaleLowerCase().startsWith(value.toLocaleLowerCase()) ? first.slice(value.length) : "";
  // With a name chosen, the recent names stay to switch to, the chosen one among them.
  const recent = owedBySuggestions(names, "");
  const chips = exact ? (recent.includes(exact.name) ? recent : [exact.name, ...recent.slice(0, 5)]) : suggestions;
  return (
    <div>
      <FieldLabel htmlFor={id} optional={optional}>
        {label}
      </FieldLabel>
      <div className="relative">
        <input
          id={id}
          className={fieldClass}
          value={value}
          maxLength={OWED_BY_MAX}
          placeholder={placeholder}
          autoComplete="off"
          autoFocus={autoFocus}
          aria-autocomplete="inline"
          aria-describedby={chips.length ? `${id}-names` : undefined}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            const atEnd = event.currentTarget.selectionStart === value.length;
            if ((event.key === "Tab" || event.key === "ArrowRight") && ghost && atEnd) {
              event.preventDefault();
              onChange(first as string);
            } else if (event.key === "Enter") {
              event.preventDefault();
              if (first) onChange(first);
              else onSubmit?.();
            }
          }}
        />
        {ghost ? (
          <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 flex items-center overflow-hidden whitespace-pre px-[13px] text-sm">
            <span className="invisible">{value}</span>
            <span className="text-dark-5 dark:text-dark-6">{ghost}</span>
          </span>
        ) : null}
      </div>
      {chips.length ? (
        <div id={`${id}-names`} className="mt-2 flex flex-wrap gap-1.5" aria-label="Names used before">
          {chips.map((name) => {
            const chosen = owedByKey(name) === typed;
            return (
              <button
                key={name}
                type="button"
                aria-pressed={chosen}
                onClick={() => onChange(chosen ? "" : name)}
                className={`inline-flex h-7 max-w-full items-center gap-1.5 rounded-full border pl-1 pr-2.5 text-xs font-medium transition-colors ${
                  chosen
                    ? "border-primary bg-primary/10 text-primary"
                    : name === first
                      ? "border-primary/60 text-dark hover:bg-primary/5 dark:text-white"
                      : "border-stroke text-dark hover:border-primary/60 hover:bg-primary/5 dark:border-dark-3 dark:text-white"
                }`}
              >
                <Initial name={name} active={chosen} />
                <span className="truncate">{name}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      {hint ? <p className="mt-1.5 text-xs text-dark-5 dark:text-dark-6">{hint}</p> : null}
    </div>
  );
}
