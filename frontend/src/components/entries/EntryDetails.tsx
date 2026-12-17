"use client";

/**
 * An open entry, the same on every screen: Needs attention (only when
 * something does), Details, Type, How it was classified, the statement's own
 * data (folded), then the screen's actions. Only what can be edited and the
 * actions differ: the staged import and To review edit in place, the
 * Transactions page reads.
 */

import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { ENTRY_DETAILS, ENTRY_TYPE } from "@/lib/glossary";
import { entryKindOptions, type ClassificationSummary, type EntryKind } from "@/lib/entryDetails";
import { formatDay } from "@/lib/dates";
import type { ReviewPrecedent } from "@/lib/reviewTypes";
import { segmentedItem, segmentedTrack } from "@/components/ui/PageTabs";
import { cn } from "@/lib/utils";

export interface AttentionItem {
  key: string;
  /** One plain line saying what needs doing. */
  text?: ReactNode;
  /** Its action, at the end of the line. */
  action?: ReactNode;
  /** Or a whole control under it (a repayment to confirm, a question to answer). */
  body?: ReactNode;
}

export interface DetailCell {
  key: string;
  label: string;
  value: ReactNode;
  /** A quiet second line under the value. */
  note?: ReactNode;
}

/** The parts a screen adds to an open entry. */
export interface EntryDetailSlots {
  attention?: AttentionItem[];
  /** Cells after the account (statement or source, balance, foreign amount, time, image). */
  details?: DetailCell[];
  /** A quiet line under the account, e.g. the card. */
  accountNote?: ReactNode;
  /** Beside the type control: Reimbursable… and the like. */
  typeActions?: ReactNode;
  /** Under the type control: an open editor. */
  typePanel?: ReactNode;
  /** Replaces the one worked out from the row's own data. */
  classification?: ReactNode;
  /** More lines under the one worked out from the row's own data. */
  classificationExtra?: ReactNode[];
  /** Statement data keys shown above already. */
  omitStatementData?: string[];
  actions?: ReactNode;
}

export const sectionHeading = "text-xs font-semibold text-dark-5 dark:text-dark-6";
const muted = "text-dark-5 dark:text-dark-6";

function Section({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cn("flex flex-col gap-2", className)}>
      <h4 className={sectionHeading}>{title}</h4>
      {children}
    </section>
  );
}

export function EntryDetailsLayout({
  attention,
  details,
  detailsLead,
  type,
  extra,
  classification,
  statementData,
  actions,
}: {
  attention?: AttentionItem[];
  details?: DetailCell[];
  /** Fields before the grid, e.g. the phone card's description, date and amount. */
  detailsLead?: ReactNode;
  type?: ReactNode;
  /** The screen's own block after the type, without a heading. */
  extra?: ReactNode;
  classification?: ReactNode;
  statementData?: Array<{ key: string; label: string; value: string }>;
  actions?: ReactNode;
}) {
  return (
    <div className="flex max-w-5xl flex-col gap-4 text-sm">
      {attention?.length ? <AttentionCallout items={attention} /> : null}
      {details?.length || detailsLead ? (
        <Section title={ENTRY_DETAILS.details}>
          {detailsLead}
          {details?.length ? <DetailGrid cells={details} /> : null}
        </Section>
      ) : null}
      {type ? <Section title={ENTRY_DETAILS.type}>{type}</Section> : null}
      {extra ? <div>{extra}</div> : null}
      {classification ? <Section title={ENTRY_DETAILS.classified}>{classification}</Section> : null}
      {statementData?.length ? <StatementData rows={statementData} /> : null}
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** One callout listing what needs doing, each with its action. */
export function AttentionCallout({ items }: { items: AttentionItem[] }) {
  return (
    <section aria-label={ENTRY_DETAILS.attention} className="flex flex-col gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
      <h4 className="text-xs font-semibold text-dark dark:text-white">{ENTRY_DETAILS.attention}</h4>
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <li key={item.key} className="flex flex-col gap-2">
            {item.text || item.action ? (
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                {item.text ? <span className="min-w-0 text-dark dark:text-white">{item.text}</span> : <span />}
                {item.action ? <div className="flex flex-wrap items-center gap-2">{item.action}</div> : null}
              </div>
            ) : null}
            {item.body}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Label over value, at most three to a row, never wider than a reading width. */
export function DetailGrid({ cells }: { cells: DetailCell[] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
      {cells.map((cell) => (
        <div key={cell.key} className="flex min-w-0 flex-col gap-1">
          <dt className={cn("text-xs", muted)}>{cell.label}</dt>
          <dd className="min-w-0 break-words text-dark dark:text-white">{cell.value}</dd>
          {cell.note ? <dd className={cn("text-xs", muted)}>{cell.note}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

/**
 * The entry's type as one segmented control (Expense or Income / Internal /
 * Reimbursement), with its links beside it. Read-only, it says the type in words.
 */
export function EntryTypeControl({
  kind,
  income,
  onChange,
  disabled,
  actions,
  note,
  panel,
}: {
  kind: EntryKind;
  income: boolean;
  /** Without it the type is shown, not chosen. */
  onChange?: (kind: EntryKind) => void;
  disabled?: boolean;
  /** Beside it: Reimbursable…, Reimbursed by…, the linked expenses. */
  actions?: ReactNode;
  /** A quiet line after it, e.g. why it was detected. */
  note?: ReactNode;
  /** Under it: an open editor. */
  panel?: ReactNode;
}) {
  const options = entryKindOptions(income);
  const current = options.find((option) => option.value === kind) ?? options[0];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {onChange ? (
          <div role="radiogroup" aria-label={ENTRY_TYPE.field} className={cn(segmentedTrack, "h-9")}>
            {options.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={option.value === kind}
                disabled={disabled}
                onClick={() => option.value !== kind && onChange(option.value)}
                className={segmentedItem(option.value === kind)}
              >
                {option.label}
              </button>
            ))}
          </div>
        ) : (
          <span className="font-medium text-dark dark:text-white">{current.label}</span>
        )}
        {actions}
      </div>
      {note ? <p className={cn("text-xs", muted)}>{note}</p> : null}
      {panel}
    </div>
  );
}

type HowClassifiedProps = {
  summary: ClassificationSummary | null;
  precedents?: ReviewPrecedent[];
  /** More plain lines, e.g. "Added to this import by the assistant". */
  extra?: ReactNode[];
  formatAmount: (value: number) => string;
};

/** How it was classified, or null when there's nothing to say (so the section is left out). */
export const howClassified = (props: HowClassifiedProps) =>
  props.summary || props.precedents?.length || props.extra?.some(Boolean) ? <HowClassified {...props} /> : null;

/** How it was classified: one sentence, its reason, the details, and what it was based on. */
export function HowClassified({
  summary,
  precedents,
  extra,
  formatAmount,
}: HowClassifiedProps) {
  const lines = (extra ?? []).filter(Boolean);
  if (!summary && !precedents?.length && !lines.length) return null;
  return (
    <div className="flex max-w-3xl flex-col gap-1.5">
      {summary ? (
        <p className="text-dark dark:text-white">
          <span className="font-medium">{summary.sentence}</span>
          {summary.reason && !summary.changed ? <span> — {summary.reason}</span> : null}
        </p>
      ) : null}
      {/* Changed since: the reason was for the earlier choice, so it stands on its own line. */}
      {summary?.reason && summary.changed ? <p className="text-dark dark:text-white">{summary.reason}</p> : null}
      {summary?.facts.length ? (
        <p className={cn("text-xs", muted)}>
          {summary.facts.map(([label, value], i) => (
            <span key={label}>
              {i ? " · " : ""}
              {label} <span className="text-dark dark:text-white">{value}</span>
            </span>
          ))}
        </p>
      ) : null}
      {summary?.conflict ? <p className={cn("text-xs", muted)}>{summary.conflict}</p> : null}
      {lines.map((line, i) => (
        <p key={i} className={cn("text-xs", muted)}>
          {line}
        </p>
      ))}
      {precedents?.length ? (
        <div className="mt-1 flex flex-col gap-1">
          <span className={cn("text-xs", muted)}>Based on</span>
          <ul className="flex flex-col gap-1 text-xs">
            {precedents.map((item) => (
              <li key={item.id} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-dark dark:text-white">
                  {formatDay(item.date)} · {item.label || item.description} · {item.category || "Uncategorized"}
                </span>
                <span className={cn("shrink-0 tabular-nums", muted)}>
                  {(item.amountIn ?? 0) > 0 ? `+${formatAmount(item.amountIn ?? 0)}` : `−${formatAmount(item.amountOut ?? 0)}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** The statement's own fields, folded until asked for. */
export function StatementData({ rows }: { rows: Array<{ key: string; label: string; value: string }> }) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label={ENTRY_DETAILS.statementData} className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={cn("inline-flex items-center gap-1 self-start text-xs font-semibold hover:text-dark dark:hover:text-white", muted)}
      >
        <ChevronRight className={cn("size-4 transition-transform", open && "rotate-90")} />
        {ENTRY_DETAILS.statementData}
      </button>
      {open ? (
        <dl className="grid grid-cols-1 gap-x-8 gap-y-2 pl-5 text-xs sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((row) => (
            <div key={row.key} className="flex min-w-0 flex-col">
              <dt className={muted}>{row.label}</dt>
              <dd className="whitespace-pre-line break-words text-dark dark:text-white">{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}
