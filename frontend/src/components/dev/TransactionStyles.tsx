"use client";

/**
 * Design exploration for the Transactions list: today's row and five
 * alternative styles, on sample data (shared/dev/transactionSamples). Only
 * the dev route /dev/transaction-styles renders this; nothing in the app
 * uses it.
 */

import { useEffect, type ReactNode } from "react";
import { ArrowLeftRight, ChevronRight, Link2, Plane, Receipt, Scissors } from "lucide-react";
import { ExpandableTransactionList } from "@/components/transactions/ExpandableTransactionList";
import type { TransactionCardTransaction } from "@/components/transactions/TransactionCard";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { DotLabel } from "@/components/ui/DotLabel";
import { useThemeStore } from "@/lib/stores/themeStore";
import { formatDay } from "@/lib/dates";
import {
  amountOf,
  isIncome,
  originalText,
  plainAmount,
  sampleDays,
  sampleFlag,
  SAMPLE_TRANSACTIONS,
  type SampleTransaction,
} from "../../../shared/dev/transactionSamples";

const logoSrc = (t: SampleTransaction) => (t.logo ? `/dev/transaction-styles/logos/${t.logo}.png` : null);

function Logo({ t, size = 36, round = false }: { t: SampleTransaction; size?: number; round?: boolean }) {
  const src = logoSrc(t);
  if (!src) return <CategoryIcon category={t.category} size={size} className={round ? "!rounded-full" : ""} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      className={`shrink-0 border border-stroke bg-white object-cover dark:border-dark-3 ${round ? "rounded-full" : "rounded-lg"}`}
      style={{ width: size, height: size }}
    />
  );
}

const internal = (t: SampleTransaction) => t.linkage?.type === "internal";
const cardText = (t: SampleTransaction) => (t.card ? `•• ${t.card.last4}` : null);

/** "-12.40" / "+5,850.00"; spending in the text colour, money in green, transfers grey. */
function Amount({ t, className = "", sign = true }: { t: SampleTransaction; className?: string; sign?: boolean }) {
  const tone = internal(t)
    ? "text-dark-5 dark:text-dark-6"
    : isIncome(t)
      ? "text-green dark:text-green-light"
      : "text-dark dark:text-white";
  return (
    <span className={`figure whitespace-nowrap ${tone} ${className}`}>
      {sign ? (isIncome(t) ? "+" : internal(t) ? "" : "−") : ""}
      {plainAmount(amountOf(t))}
    </span>
  );
}

const muted = "text-dark-5 dark:text-dark-6";
const flagTone = (tone: "amber" | "neutral") => (tone === "amber" ? "text-amber-700 dark:text-amber-300" : muted);

/** What the row links to, as plain words: "To OCBC", "Paid back 23.40", "Pays back Sushiro…". */
function linkText(t: SampleTransaction) {
  if (!t.linkage || !t.linkedTo) return null;
  if (t.linkage.type === "internal") return `To ${t.linkedTo.label}`;
  if (t.linkage.type === "reimbursed") return `${plainAmount(t.linkedTo.amount)} paid back`;
  return `Pays back ${t.linkedTo.label}`;
}

// ---------------------------------------------------------------- 0 · Today

const toCard = (t: SampleTransaction): TransactionCardTransaction => ({
  id: t.id,
  date: t.date,
  description: t.description,
  label: t.label,
  amountIn: t.amountIn,
  amountOut: t.amountOut,
  balance: null,
  currency: "SGD",
  accountIdentifier: t.account.id,
  account: t.account,
  card: (t.card as TransactionCardTransaction["card"]) ?? null,
  category: t.category,
  imageId: t.logo ? `dev-${t.logo}` : null,
  originalCurrency: t.originalCurrency ?? null,
  originalAmount: t.originalAmount ?? null,
  sgdAmountStatus: t.sgdAmountStatus ?? null,
  linkage: t.linkage ?? null,
  reimbursable: t.reimbursable,
  reviewStatus: t.reviewStatus ?? null,
  entrySource: t.entrySource ?? null,
  statementStatus: (t.statementStatus as TransactionCardTransaction["statementStatus"]) ?? null,
  reconciled: t.reconciled ?? null,
  tripEntries: t.trip ? [{ id: `e-${t.id}`, type: "expense", trip: t.trip }] : undefined,
  metadata: t.metadata,
});

function Today() {
  const rows = SAMPLE_TRANSACTIONS.map(toCard);
  return (
    <ExpandableTransactionList
      transactions={rows}
      accountColorMap={Object.fromEntries(SAMPLE_TRANSACTIONS.map((t) => [t.account.id, t.account.color]))}
      accountNameMap={Object.fromEntries(SAMPLE_TRANSACTIONS.map((t) => [t.account.id, t.account.name]))}
      onEdit={() => {}}
      onDelete={() => {}}
      showAvatars
      linkedTransactionsById={Object.fromEntries(
        SAMPLE_TRANSACTIONS.map((t) => [
          t.id,
          {
            reimburses: [],
            reimbursedBy:
              t.linkage?.type === "reimbursed" && t.linkedTo
                ? [{ id: "x", date: t.date, label: t.linkedTo.label, description: "", amountIn: t.linkedTo.amount, amountOut: null, reimbursementAmount: t.linkedTo.amount }]
                : [],
          },
        ]),
      )}
    />
  );
}

// ---------------------------------------------------------------- 1 · Quiet

/** Logo, name, amount. No card, no subline; a small amber dot marks a row to look at. */
function Quiet() {
  return (
    <div className="space-y-6">
      {sampleDays().map((day) => (
        <section key={day.date}>
          <h3 className={`mb-1 px-3 text-xs font-medium ${muted}`}>{formatDay(day.date)}</h3>
          <div>
            {day.rows.map((t) => {
              const flag = sampleFlag(t);
              return (
                <div
                  key={t.id}
                  className="flex h-14 cursor-pointer items-center gap-3 rounded-lg px-3 hover:bg-white dark:hover:bg-dark-2"
                >
                  <Logo t={t} size={32} />
                  <span className="min-w-0 flex-1 truncate text-[15px] text-dark dark:text-white">{t.label}</span>
                  {flag && flag.tone === "amber" && (
                    <span aria-label={flag.text} title={flag.text} className="size-1.5 shrink-0 rounded-full bg-amber-500" />
                  )}
                  <Amount t={t} className="text-[15px]" />
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- 2 · Ledger

/** Two lines: name and amount; category · account and one note. Day cards as today, no stripe or chips. */
function Ledger() {
  return (
    <div className="space-y-5">
      {sampleDays().map((day) => (
        <section key={day.date}>
          <div className="mb-2 flex items-baseline justify-between px-1">
            <h3 className="text-sm font-semibold text-dark dark:text-white">{formatDay(day.date)}</h3>
            <span className={`figure text-xs ${muted}`}>
              {day.net >= 0 ? "+" : "−"}
              {plainAmount(day.net)}
            </span>
          </div>
          <div className="overflow-hidden rounded-xl bg-white shadow-card dark:bg-dark-2">
            {day.rows.map((t, i) => {
              const flag = sampleFlag(t);
              const right = flag ? flag.text : originalText(t) || linkText(t);
              return (
                <div
                  key={t.id}
                  className={`flex cursor-pointer items-center gap-3 px-4 py-3 hover:bg-gray-1 dark:hover:bg-dark-3/50 ${
                    i ? "border-t border-stroke dark:border-dark-3" : ""
                  }`}
                >
                  <Logo t={t} size={40} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-4">
                      <span className="truncate font-semibold text-dark dark:text-white">{t.label}</span>
                      <Amount t={t} className="text-base" />
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-4 text-xs">
                      <span className={`flex min-w-0 items-center gap-1.5 ${muted}`}>
                        <DotLabel color={t.category.color} className="shrink-0">
                          {t.category.name}
                        </DotLabel>
                        <span aria-hidden>·</span>
                        <span className="truncate">
                          {[t.account.name, cardText(t)].filter(Boolean).join(" ")}
                        </span>
                      </span>
                      {right && (
                        <span className={`shrink-0 ${flag ? flagTone(flag.tone) : muted}`}>{right}</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- 3 · Daybook

/** One card per day with its totals in the card's header; aligned columns (time, name, category, account, amount). */
function Daybook() {
  return (
    <div className="space-y-4">
      {sampleDays().map((day) => (
        <section key={day.date} className="overflow-hidden rounded-xl bg-white shadow-card dark:bg-dark-2">
          <header className="flex items-center justify-between border-b border-stroke bg-gray-1 px-4 py-2.5 dark:border-dark-3 dark:bg-dark-3/40">
            <h3 className="text-sm font-semibold text-dark dark:text-white">
              {formatDay(day.date)}
              <span className={`ml-2 font-normal ${muted}`}>{day.rows.length} transactions</span>
            </h3>
            <span className={`figure text-xs ${muted}`}>
              Spent <span className="text-dark dark:text-white">{plainAmount(day.spent)}</span>
              {day.net + day.spent > 0 && (
                <>
                  {"  ·  "}In <span className="text-green dark:text-green-light">{plainAmount(day.net + day.spent)}</span>
                </>
              )}
            </span>
          </header>
          {day.rows.map((t, i) => {
            const flag = sampleFlag(t);
            return (
              <div
                key={t.id}
                className={`grid cursor-pointer grid-cols-[48px_minmax(0,1fr)_140px_250px_110px] items-center gap-4 px-4 py-2 text-sm hover:bg-gray-1 dark:hover:bg-dark-3/50 ${
                  i ? "border-t border-stroke/70 dark:border-dark-3/70" : ""
                }`}
              >
                <span className={`figure text-xs ${muted}`}>{t.time}</span>
                <span className="flex min-w-0 items-center gap-3">
                  <Logo t={t} size={28} />
                  <span className="truncate font-medium text-dark dark:text-white">{t.label}</span>
                  {flag && <span className={`shrink-0 text-xs ${flagTone(flag.tone)}`}>{flag.text}</span>}
                </span>
                <DotLabel color={t.category.color} className={`text-xs ${muted}`}>
                  {t.category.name}
                </DotLabel>
                <DotLabel color={t.account.color} className={`text-xs ${muted}`}>
                  {[t.account.name, cardText(t)].filter(Boolean).join(" ")}
                </DotLabel>
                <span className="text-right">
                  <Amount t={t} />
                  {originalText(t) && <span className={`block text-[11px] ${muted}`}>{originalText(t)}</span>}
                </span>
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- 4 · Bank app

/** The account as a tiny card in its colour, with the card's last four. */
function MiniCard({ t }: { t: SampleTransaction }) {
  return (
    <span
      title={t.account.name}
      className="inline-flex h-6 w-9 shrink-0 items-end justify-end rounded-[3px] px-1 pb-0.5 text-[9px] font-semibold leading-none text-white"
      style={{ backgroundColor: t.account.color }}
    >
      {t.card?.last4 ?? ""}
    </span>
  );
}

const dayName = (date: string) =>
  date === "2026-12-15" ? "Today" : date === "2026-12-14" ? "Yesterday" : formatDay(date);

/** Amount first, big; the merchant under it; the account as a mini card. Category lives only in the fallback tile. */
function BankApp() {
  return (
    <div className="mx-auto max-w-[680px] space-y-6">
      {sampleDays().map((day) => (
        <section key={day.date}>
          <div className="mb-2 flex items-end justify-between px-1">
            <h3 className="font-display text-lg font-bold text-dark dark:text-white">{dayName(day.date)}</h3>
            <span className={`text-xs ${muted}`}>
              Spent <span className="figure text-sm text-dark dark:text-white">{plainAmount(day.spent)}</span>
            </span>
          </div>
          <div className="space-y-2">
            {day.rows.map((t) => {
              const flag = sampleFlag(t);
              return (
                <div
                  key={t.id}
                  className="flex cursor-pointer items-center gap-3 rounded-xl bg-white px-4 py-3 shadow-card hover:bg-gray-1 dark:bg-dark-2 dark:hover:bg-dark-3/60"
                >
                  <Logo t={t} size={44} round />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <Amount t={t} className="text-xl font-semibold" />
                      {originalText(t) && <span className={`text-xs ${muted}`}>{originalText(t)}</span>}
                    </div>
                    <div className={`truncate text-sm ${muted}`}>
                      {t.label}
                      {flag && <span className={`ml-2 text-xs ${flagTone(flag.tone)}`}>{flag.text}</span>}
                    </div>
                  </div>
                  {internal(t) ? (
                    <ArrowLeftRight className={`size-4 ${muted}`} />
                  ) : (
                    <MiniCard t={t} />
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- 5 · Detail card

function Tag({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded border border-stroke px-1.5 py-0.5 text-[11px] text-dark-5 dark:border-dark-3 dark:text-dark-6">
      {icon}
      {children}
    </span>
  );
}

/** The tags a row carries: trip, split, link, reimbursable. */
function tagsOf(t: SampleTransaction) {
  const tags: { key: string; icon: ReactNode; text: string }[] = [];
  if (t.trip) tags.push({ key: "trip", icon: <Plane className="size-3" />, text: t.trip.name });
  if (t.split) tags.push({ key: "split", icon: <Scissors className="size-3" />, text: `Split ${t.split.part} of ${t.split.of}` });
  if (t.linkage?.type === "internal") tags.push({ key: "link", icon: <ArrowLeftRight className="size-3" />, text: linkText(t)! });
  if (t.linkage?.type === "reimbursed") tags.push({ key: "link", icon: <Link2 className="size-3" />, text: linkText(t)! });
  if (t.linkage?.type === "reimbursement") tags.push({ key: "link", icon: <Receipt className="size-3" />, text: linkText(t)! });
  if (t.reimbursable) tags.push({ key: "reimb", icon: null, text: "Reimbursable" });
  return tags;
}

/** Wide screens: each transaction a card with its bank text, category, account, tags and amount in columns. */
function DetailCards() {
  return (
    <div className="space-y-6">
      {sampleDays().map((day) => (
        <section key={day.date}>
          <h3 className="mb-2 px-1 text-sm font-semibold text-dark dark:text-white">{formatDay(day.date)}</h3>
          <div className="space-y-2">
            {day.rows.map((t) => {
              const flag = sampleFlag(t);
              return (
                <div
                  key={t.id}
                  className="grid cursor-pointer grid-cols-[44px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.1fr)_130px_16px] items-center gap-4 rounded-xl bg-white px-4 py-3 shadow-card hover:ring-1 hover:ring-primary/40 dark:bg-dark-2"
                >
                  <Logo t={t} size={44} />
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-dark dark:text-white">{t.label}</div>
                    <div className={`mt-0.5 truncate font-mono text-[11px] uppercase ${muted}`}>{t.description}</div>
                    {tagsOf(t).length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {tagsOf(t).map((tag) => (
                          <Tag key={tag.key} icon={tag.icon}>
                            {tag.text}
                          </Tag>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 text-xs">
                    <DotLabel color={t.category.color} className="text-dark dark:text-white">
                      {t.category.name}
                    </DotLabel>
                    <div className={`mt-1 ${muted}`}>{t.time}</div>
                  </div>
                  <div className="min-w-0 text-xs">
                    <DotLabel color={t.account.color} className="text-dark dark:text-white">
                      {t.account.name}
                    </DotLabel>
                    <div className={`mt-1 ${muted}`}>{cardText(t) ? `Visa ${cardText(t)}` : " "}</div>
                  </div>
                  <div className="text-right">
                    <Amount t={t} className="text-lg font-semibold" />
                    {originalText(t) && <div className={`text-xs ${muted}`}>{originalText(t)}</div>}
                    {flag && <div className={`text-xs ${flagTone(flag.tone)}`}>{flag.text}</div>}
                  </div>
                  <ChevronRight className={`size-4 ${muted}`} />
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- page

export const STYLE_NAMES = ["Today", "Quiet", "Ledger", "Daybook", "Bank app", "Detail card"];
const STYLES = [Today, Quiet, Ledger, Daybook, BankApp, DetailCards];

export function TransactionStyles({ style, dark }: { style: number; dark: boolean }) {
  const setTheme = useThemeStore((s) => s.setTheme);
  useEffect(() => setTheme(dark ? "dark" : "light"), [dark, setTheme]);
  const Style = STYLES[style] ?? Quiet;
  return (
    <div className="min-h-screen bg-gray-2 p-6 dark:bg-dark-bg">
      <div id="mock" className="mx-auto w-[1100px]">
        <p className={`mb-4 text-xs ${muted}`}>
          Mockup {style} · {STYLE_NAMES[style] ?? STYLE_NAMES[1]} · sample data
        </p>
        <Style />
      </div>
    </div>
  );
}
