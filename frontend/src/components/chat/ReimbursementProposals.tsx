"use client";
import { useState, type ReactNode } from "react";
import { ArrowDownLeft, ArrowUpRight, ChevronRight } from "lucide-react";
import {
  CARD_ROWS,
  changeLineView,
  changeLinesLabel,
  formatMoney,
  markPeople,
  markRowView,
  skippedGroups,
  unusedRepaymentText,
  type MarkPreview,
  type RepaymentChangePreview,
} from "@/lib/chat/client";
import { Notice } from "./Notice";

const muted = "text-xs text-dark-5 dark:text-dark-6";

function Section({ title, count, children }: { title: string; count?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-lg border border-stroke dark:border-stroke-dark">
      <header className="flex items-baseline justify-between gap-3 bg-gray-1 px-4 py-2.5 dark:bg-dark-2">
        <h3 className="min-w-0 text-sm font-semibold">{title}</h3>
        {count && <span className={`shrink-0 tabular-nums ${muted}`}>{count}</span>}
      </header>
      {children}
    </section>
  );
}

function Row({ title, date, amount, notes = [] }: { title: string; date: string; amount?: string; notes?: string[] }) {
  return (
    <li className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
      <span className="min-w-0">
        <span className="block truncate font-medium">{title}</span>
        <span className={`block ${muted}`}>{date}</span>
        {notes.map((note) => (
          <span key={note} className={`block break-words ${muted}`}>
            {note}
          </span>
        ))}
      </span>
      {amount && <span className="shrink-0 font-semibold tabular-nums">{amount}</span>}
    </li>
  );
}

const List = ({ children }: { children: ReactNode }) => <ul className="divide-y divide-stroke dark:divide-stroke-dark">{children}</ul>;

/** Expenses marked as owed, given to someone else or unmarked: who owes what, the rows, and what is left out. */
export function MarkReimbursableView({ preview }: { preview: MarkPreview }) {
  const [all, setAll] = useState(false);
  const rows = preview.rows || [];
  const shown = all ? rows : rows.slice(0, CARD_ROWS);
  const skipped = skippedGroups(preview.skipped);
  return (
    <div className="space-y-4">
      <Section title={preview.action === "unmark" ? "Unmarked" : "Owed to you"}>
        <List>
          {markPeople(preview, formatMoney).map((person) => (
            <Row key={person.key} title={person.name} date={person.detail} amount={person.amount} />
          ))}
        </List>
        {preview.note && <p className="border-t border-stroke px-4 py-2.5 text-sm dark:border-stroke-dark">Note: {preview.note}</p>}
      </Section>
      {(preview.unusedRepayments || []).map((repayment) => (
        <Notice key={`${repayment.id}:${repayment.name}`} tone="warning">
          {unusedRepaymentText(repayment, formatMoney)}
        </Notice>
      ))}
      <Section title="Expenses" count={String(rows.length)}>
        <List>
          {shown.map((row) => {
            const view = markRowView(row, preview, formatMoney);
            return <Row key={view.id} title={view.title} date={view.date} amount={view.amount} notes={view.notes} />;
          })}
        </List>
        {shown.length < rows.length && (
          <button
            type="button"
            onClick={() => setAll(true)}
            className="w-full border-t border-stroke px-4 py-2.5 text-sm font-medium text-primary hover:bg-gray-1 dark:border-stroke-dark dark:hover:bg-dark-2"
          >
            Show all {rows.length}
          </button>
        )}
      </Section>
      {skipped.length > 0 && (
        <Section title="Skipped" count={String(preview.skipped.length)}>
          <div className="divide-y divide-stroke dark:divide-stroke-dark">
            {skipped.map((group) => (
              <details key={group.reason} className="group">
                <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-sm [&::-webkit-details-marker]:hidden">
                  <ChevronRight className="h-4 w-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
                  <span className="min-w-0 flex-1 break-words">{group.reason}</span>
                  <span className={`shrink-0 tabular-nums ${muted}`}>{group.rows.length}</span>
                </summary>
                <List>
                  {group.rows.map((row) => (
                    <Row key={row.id} title={row.title} date={row.date} />
                  ))}
                </List>
              </details>
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}

/** Changes to repayments: each with the money it is about, what it pays back and what else changes. */
export function RepaymentChangeView({ preview }: { preview: RepaymentChangePreview }) {
  return (
    <div className="space-y-4">
      {(preview.items || []).map((item, index) => {
        const subject = item.subject && changeLineView(item.subject, formatMoney);
        const Direction = item.subject?.direction === "in" ? ArrowDownLeft : ArrowUpRight;
        const label = changeLinesLabel(item);
        return (
          <Section key={index} title={item.heading}>
            {subject && (
              <div className="flex items-start gap-2 px-4 py-2.5 text-sm">
                <Direction className={`mt-0.5 h-4 w-4 shrink-0 ${item.subject?.direction === "in" ? "text-green" : "text-dark-5 dark:text-dark-6"}`} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{subject.title}</span>
                  <span className={`block ${muted}`}>{subject.date}</span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{subject.amount}</span>
              </div>
            )}
            {item.lines.length > 0 && (
              <div className={subject ? "border-t border-stroke dark:border-stroke-dark" : ""}>
                {label && <p className={`px-4 pt-2.5 font-medium ${muted}`}>{label}</p>}
                <List>
                  {item.lines.map((line) => {
                    const view = changeLineView(line, formatMoney);
                    return <Row key={view.id} title={view.title} date={view.date} amount={view.amount} />;
                  })}
                </List>
              </div>
            )}
            {item.notes.length > 0 && (
              <ul className="space-y-1 border-t border-stroke px-4 py-2.5 text-sm dark:border-stroke-dark">
                {item.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            )}
          </Section>
        );
      })}
    </div>
  );
}
