"use client";

/**
 * Design exploration, round 2: eight transaction-row designs that keep a
 * stripe on the row's left edge in the category's colour and each show the
 * account its own way. Every design renders the Transactions list, the staged
 * import rows and the Review rows (shared/dev/transactionSamplesRound2). Only
 * the dev route /dev/transaction-styles-2 renders this; nothing in the app
 * uses it.
 */

import { useEffect, type CSSProperties, type ReactNode } from "react";
import { Check, CreditCard, Landmark, Pencil, Sparkles, Wallet } from "lucide-react";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { useThemeStore } from "@/lib/stores/themeStore";
import {
  amountOf,
  isIncome,
  originalText,
  plainAmount,
  sampleFlag,
  SAMPLE_TRANSACTIONS,
  type SampleTransaction,
} from "../../../shared/dev/transactionSamples";
import {
  accountFill,
  accountKind,
  accountWithCard,
  reviewNote,
  ROUND2_NAMES,
  SAMPLE_LEGEND,
  SAMPLE_REVIEW,
  SAMPLE_STAGED,
  shortAccount,
  stateTone,
  stripeOf,
} from "../../../shared/dev/transactionSamplesRound2";
import { deepFill, luminance } from "../../../shared/tint";

// ---------------------------------------------------------------- shared bits

const muted = "text-dark-5 dark:text-dark-6";
const internal = (t: SampleTransaction) => t.linkage?.type === "internal";

type Tone = "amber" | "red" | "purple" | "neutral" | "green";
const toneClass: Record<Tone, string> = {
  amber: "text-amber-700 dark:text-amber-300",
  red: "text-red dark:text-red-light",
  purple: "text-primary dark:text-[#9A91FF]",
  green: "text-green dark:text-green-light",
  neutral: muted,
};

interface Note {
  text: string;
  tone: Tone;
  icon?: ReactNode;
}

/**
 * One row as a design gets it: the transaction plus what the page around it
 * adds (staging's checkbox and state, Review's reason and button).
 */
interface Item {
  t: SampleTransaction;
  /** Checkbox before the logo (staging, Review's selection). */
  check?: boolean;
  /** Left out of the import: faded. */
  dim?: boolean;
  /** Red: a possible duplicate. Primary: selected in Review. */
  ring?: "red" | "primary";
  /** Replaces the row's own note (flag, foreign amount, link). */
  note?: Note | null;
  /** No label yet: the name slot asks for one. */
  needsLabel?: boolean;
  /** Show the raw bank text (staging works from it). */
  raw?: boolean;
  /** "Why: …" under the row. */
  why?: string;
  /** A button: Mark reviewed, Link to expense. */
  action?: string;
}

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

/** "−12.40" / "+5,850.00"; spending in the text colour, money in green, transfers grey. */
function Amount({ t, className = "" }: { t: SampleTransaction; className?: string }) {
  const tone = internal(t) ? muted : isIncome(t) ? "text-green dark:text-green-light" : "text-dark dark:text-white";
  return (
    <span className={`figure whitespace-nowrap ${tone} ${className}`}>
      {isIncome(t) ? "+" : internal(t) ? "" : "−"}
      {plainAmount(amountOf(t))}
    </span>
  );
}

function linkText(t: SampleTransaction) {
  if (!t.linkage || !t.linkedTo) return null;
  if (t.linkage.type === "internal") return `To ${t.linkedTo.label}`;
  if (t.linkage.type === "reimbursed") return `${plainAmount(t.linkedTo.amount)} paid back`;
  return "Pays back Sushiro dinner";
}

/** The row's note: the page's (staging/Review state), else a flag, the foreign amount or the link. */
function noteOf(item: Item): Note | null {
  if (item.note !== undefined) return item.note;
  const flag = sampleFlag(item.t);
  if (flag) return { text: flag.text, tone: flag.tone === "amber" ? "amber" : "neutral" };
  const text = originalText(item.t) || linkText(item.t);
  return text ? { text, tone: "neutral" } : null;
}

function NoteText({ note, className = "" }: { note: Note | null; className?: string }) {
  if (!note) return null;
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 ${toneClass[note.tone]} ${className}`}>
      {note.icon}
      {note.text}
    </span>
  );
}

function Name({ item, className = "" }: { item: Item; className?: string }) {
  if (item.needsLabel)
    return <span className={`truncate italic text-amber-700 dark:text-amber-300 ${className}`}>Add a label</span>;
  return <span className={`truncate text-dark dark:text-white ${className}`}>{item.t.label}</span>;
}

/** The raw bank text, for staged rows. */
function Raw({ item, className = "" }: { item: Item; className?: string }) {
  if (!item.raw) return null;
  return <div className={`truncate font-mono text-[11px] uppercase ${muted} ${className}`}>{item.t.description}</div>;
}

function CheckBox({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={`inline-flex size-[18px] shrink-0 items-center justify-center rounded-[3px] border-[1.5px] ${
        checked ? "border-primary bg-primary text-white" : "border-dark-6 dark:border-dark-5"
      }`}
    >
      {checked && <Check className="size-3" strokeWidth={3} />}
    </span>
  );
}

/** The category stripe on the row's left edge (the row must be relative). */
function Stripe({ t, width = 4 }: { t: SampleTransaction; width?: number }) {
  return <span aria-hidden className="absolute inset-y-0 left-0" style={{ width, backgroundColor: stripeOf(t) }} />;
}

/** Staging and Review's frame on a row: the outline and the fade. */
const frame = (item: Item) =>
  [
    item.ring === "red" ? "ring-1 ring-inset ring-red dark:ring-red-light" : "",
    item.ring === "primary" ? "ring-[1.5px] ring-inset ring-primary bg-primary/[0.04] dark:bg-primary/10" : "",
    item.dim ? "opacity-55" : "",
  ].join(" ");

/** Review's reason and button under a row; `indent` lines it up with the text. */
function Below({ item, indent = 0 }: { item: Item; indent?: number }) {
  if (!item.why && !item.action) return null;
  return (
    <div className="mt-1.5 flex items-center justify-between gap-4 text-xs" style={{ paddingLeft: indent }}>
      <span className={`min-w-0 truncate ${muted}`}>
        {item.why && (
          <>
            <b className="font-semibold text-dark dark:text-white">Why: </b>
            {item.why}
          </>
        )}
      </span>
      {item.action && (
        <span className="shrink-0 rounded-md border border-stroke px-2.5 py-1 text-xs font-medium text-dark dark:border-dark-3 dark:text-white">
          {item.action}
        </span>
      )}
    </div>
  );
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayParts = (date: string) => {
  const d = new Date(`${date}T12:00:00`);
  return { weekday: WEEKDAYS[d.getDay()], day: d.getDate(), month: MONTHS[d.getMonth()] };
};
/** "Tue, 15 Dec" */
const shortDay = (date: string) => {
  const p = dayParts(date);
  return `${p.weekday.slice(0, 3)}, ${p.day} ${p.month}`;
};

/** Items by day, newest first, with what each day spent and its net (transfers left out). */
function days(items: Item[]) {
  const out: { date: string; items: Item[]; spent: number; net: number }[] = [];
  for (const item of items) {
    let day = out.find((d) => d.date === item.t.date);
    if (!day) out.push((day = { date: item.t.date, items: [], spent: 0, net: 0 }));
    day.items.push(item);
    if (internal(item.t)) continue;
    day.spent += Number(item.t.amountOut || 0);
    day.net += Number(item.t.amountIn || 0) - Number(item.t.amountOut || 0);
  }
  return out;
}

/** Items by account (busiest first), with what each spent. */
function accounts(items: Item[]) {
  const out: { account: SampleTransaction["account"]; card: SampleTransaction["card"]; items: Item[]; spent: number; in: number }[] = [];
  for (const item of items) {
    let group = out.find((g) => g.account.id === item.t.account.id);
    if (!group) out.push((group = { account: item.t.account, card: null, items: [], spent: 0, in: 0 }));
    group.items.push(item);
    group.card = group.card ?? item.t.card ?? null;
    if (internal(item.t)) continue;
    group.spent += Number(item.t.amountOut || 0);
    group.in += Number(item.t.amountIn || 0);
  }
  return out.sort((a, b) => b.items.length - a.items.length);
}

const signed = (n: number) => `${n >= 0 ? "+" : "−"}${plainAmount(n)}`;

/** Account colour as text: deep enough to read on white; on dark, very dark colours (SimplyGo's navy) lifted toward white. */
const accountInk = (color: string, dark: boolean) => {
  if (!dark) return deepFill(color);
  if ((luminance(color) ?? 1) >= 0.12) return color;
  const hex = color.replace("#", "");
  return `#${[0, 2, 4].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.45 + 255 * 0.55).toString(16).padStart(2, "0")).join("")}`;
};

function Legend() {
  return (
    <div className={`mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs ${muted}`}>
      {SAMPLE_LEGEND.map((a) => (
        <span key={a.id} className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full" style={{ backgroundColor: a.color }} />
          {shortAccount({ account: a })}
        </span>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- 1 · Badge

/** The account as a small disc on the logo's corner: its colour, the short name's initial. */
function CornerBadge({ t, size = 16 }: { t: SampleTransaction; size?: number }) {
  return (
    <span
      title={accountWithCard(t)}
      className="absolute -bottom-1 -right-1 inline-flex items-center justify-center rounded-full font-bold leading-none text-white ring-2 ring-white dark:ring-dark-2"
      style={{ width: size, height: size, fontSize: size * 0.56, backgroundColor: accountFill(t) }}
    >
      {shortAccount(t)[0]}
    </span>
  );
}

function Badge({ items }: { items: Item[] }) {
  return (
    <div className="space-y-5">
      {days(items).map((day) => (
        <section key={day.date}>
          <div className="mb-2 flex items-baseline justify-between px-1">
            <h3 className="text-sm font-semibold text-dark dark:text-white">{shortDay(day.date)}</h3>
            <span className={`text-xs ${muted}`}>
              Spent <span className="figure text-dark dark:text-white">{plainAmount(day.spent)}</span>
            </span>
          </div>
          <div className="overflow-hidden rounded-xl bg-white shadow-card dark:bg-dark-2">
            {day.items.map((item, i) => {
              const { t } = item;
              return (
                <div
                  key={t.id}
                  className={`relative px-4 py-3 pl-5 ${i ? "border-t border-stroke dark:border-dark-3" : ""} ${frame(item)}`}
                >
                  <Stripe t={t} />
                  <div className="flex items-center gap-3">
                    {item.check !== undefined && <CheckBox checked={item.check} />}
                    <span className="relative shrink-0">
                      <Logo t={t} size={40} />
                      <CornerBadge t={t} />
                    </span>
                    <div className="ml-1 min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-4">
                        <Name item={item} className="font-semibold" />
                        <Amount t={t} className="text-base" />
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-4 text-xs">
                        <span className={`truncate ${muted}`}>{t.category.name}</span>
                        <NoteText note={noteOf(item)} />
                      </div>
                      <Raw item={item} className="mt-0.5" />
                    </div>
                  </div>
                  <Below item={item} indent={item.check !== undefined ? 86 : 56} />
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- 2 · Statement

/** The card as a statement prints it: network mark and last four; an account without a card by its short name. */
function CardMark({ t }: { t: SampleTransaction }) {
  if (!t.card) return <span className="font-mono text-xs uppercase text-dark dark:text-white">{shortAccount(t)}</span>;
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-xs text-dark dark:text-white">
      <span className="rounded-[2px] border border-current px-1 text-[9px] font-bold italic leading-[13px] tracking-wide">
        VISA
      </span>
      {t.card.last4}
    </span>
  );
}

const STATEMENT_COLS = "grid-cols-[72px_minmax(0,1fr)_150px_150px_120px]";

function Statement({ items }: { items: Item[] }) {
  const withCheck = items.some((item) => item.check !== undefined);
  return (
    <div className="overflow-hidden rounded-xl bg-white font-mono shadow-card dark:bg-dark-2">
      <div
        className={`grid ${STATEMENT_COLS} gap-4 border-b border-stroke bg-gray-1 py-2 pl-5 pr-4 text-[11px] uppercase tracking-wide dark:border-dark-3 dark:bg-dark-3/40 ${muted}`}
      >
        <span>Date</span>
        <span>Description</span>
        <span>Category</span>
        <span>Card</span>
        <span className="text-right">Amount</span>
      </div>
      {days(items).map((day) => (
        <div key={day.date}>
          {day.items.map((item, i) => {
            const { t } = item;
            const note = noteOf(item);
            const p = dayParts(day.date);
            return (
              <div key={t.id} className={`relative border-b border-stroke/70 py-2 pl-5 pr-4 dark:border-dark-3/70 ${frame(item)}`}>
                <Stripe t={t} />
                <div className={`grid ${STATEMENT_COLS} items-center gap-4 text-[13px]`}>
                  <span className={`flex items-center gap-2 text-xs ${muted}`}>
                    {withCheck && <CheckBox checked={!!item.check} />}
                    {i === 0 ? `${String(p.day).padStart(2, "0")} ${p.month.toUpperCase()}` : ""}
                  </span>
                  <span className="flex min-w-0 items-baseline gap-3 font-sans">
                    <Name item={item} className="font-medium" />
                    {note && <NoteText note={note} className="text-xs" />}
                  </span>
                  <span className={`truncate text-xs ${muted}`}>{t.category.name}</span>
                  <CardMark t={t} />
                  <span className="text-right">
                    <span
                      className={`whitespace-nowrap tabular-nums ${
                        internal(t) ? muted : isIncome(t) ? "text-green dark:text-green-light" : "text-dark dark:text-white"
                      }`}
                    >
                      {isIncome(t) ? "+" : internal(t) ? "" : "−"}
                      {plainAmount(amountOf(t))}
                    </span>
                  </span>
                </div>
                {item.raw && <div className={`mt-0.5 pl-[88px] text-[11px] uppercase ${muted}`}>{t.description}</div>}
                <Below item={item} indent={88} />
              </div>
            );
          })}
          <div className={`flex justify-end gap-3 border-b border-stroke bg-gray-1/60 py-1.5 pr-4 text-xs dark:border-dark-3 dark:bg-dark-3/20 ${muted}`}>
            <span>Day total</span>
            <span className="w-[120px] text-right tabular-nums text-dark dark:text-white">{signed(day.net)}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- 3 · Calendar

/** The account as a small solid chip in its colour. */
function AccountChip({ t }: { t: SampleTransaction }) {
  return (
    <span
      className="inline-block whitespace-nowrap rounded px-1.5 py-px text-[10px] font-semibold leading-4 text-white"
      style={{ backgroundColor: accountFill(t) }}
    >
      {t.card ? `${shortAccount(t)} ${t.card.last4}` : shortAccount(t)}
    </span>
  );
}

function Calendar({ items }: { items: Item[] }) {
  return (
    <div className="space-y-4">
      {days(items).map((day) => {
        const p = dayParts(day.date);
        return (
          <section key={day.date} className="flex gap-4">
            <div className="w-[72px] shrink-0 pt-2 text-center">
              <div className="font-display text-[28px] font-bold leading-none text-dark dark:text-white">{p.day}</div>
              <div className={`mt-1 text-[11px] font-semibold uppercase tracking-wider ${muted}`}>
                {p.weekday.slice(0, 3)} · {p.month}
              </div>
              <div className={`figure mt-2 text-xs ${muted}`}>−{plainAmount(day.spent)}</div>
            </div>
            <div className="min-w-0 flex-1 overflow-hidden rounded-xl bg-white shadow-card dark:bg-dark-2">
              {day.items.map((item, i) => {
                const { t } = item;
                return (
                  <div
                    key={t.id}
                    className={`relative px-4 py-3.5 pl-5 ${i ? "border-t border-stroke dark:border-dark-3" : ""} ${frame(item)}`}
                  >
                    <Stripe t={t} />
                    <div className="flex items-center gap-3.5">
                      {item.check !== undefined && <CheckBox checked={item.check} />}
                      <Logo t={t} size={36} round />
                      <div className="min-w-0 flex-1">
                        <Name item={item} className="block font-medium" />
                        <div className="mt-0.5 flex items-center gap-2 text-xs">
                          <span className={muted}>{t.category.name}</span>
                          <NoteText note={noteOf(item)} />
                        </div>
                        <Raw item={item} />
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <Amount t={t} className="text-[17px]" />
                        <AccountChip t={t} />
                      </div>
                    </div>
                    <Below item={item} indent={item.check !== undefined ? 80 : 50} />
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- 4 · Wallets

function Wallets({ items }: { items: Item[] }) {
  const groups = accounts(items);
  return (
    <div className={groups.length > 1 ? "columns-2 gap-4" : ""}>
      {groups.map((g) => (
        <section key={g.account.id} className="mb-4 break-inside-avoid overflow-hidden rounded-xl bg-white shadow-card dark:bg-dark-2">
          <header
            className="flex items-center justify-between gap-3 px-4 py-2.5 text-white"
            style={{ backgroundColor: deepFill(g.account.color) }}
          >
            <span className="truncate text-sm font-semibold">
              {g.account.name}
              {g.card && <span className="ml-2 font-normal opacity-80">·· {g.card.last4}</span>}
            </span>
            <span className="shrink-0 text-xs opacity-90">
              {g.items.length} · {g.spent > 0 ? "Spent" : "In"} <span className="figure">{plainAmount(g.spent > 0 ? g.spent : g.in)}</span>
            </span>
          </header>
          {g.items.map((item, i) => {
            const { t } = item;
            const p = dayParts(t.date);
            return (
              <div key={t.id} className={`relative py-2 pl-5 pr-4 ${i ? "border-t border-stroke dark:border-dark-3" : ""} ${frame(item)}`}>
                <Stripe t={t} />
                <div className="flex items-center gap-3">
                  {item.check !== undefined && <CheckBox checked={item.check} />}
                  <span className={`w-7 shrink-0 text-center leading-tight ${muted}`}>
                    <span className="block text-sm font-semibold text-dark dark:text-white">{p.day}</span>
                    <span className="block text-[10px] uppercase">{p.month}</span>
                  </span>
                  <Logo t={t} size={28} />
                  <div className="min-w-0 flex-1">
                    <Name item={item} className="block text-sm font-medium" />
                    <div className="flex items-center gap-2 text-xs">
                      <span className={`truncate ${muted}`}>{t.category.name}</span>
                      <NoteText note={noteOf(item)} />
                    </div>
                    <Raw item={item} />
                  </div>
                  <Amount t={t} className="text-sm" />
                </div>
                <Below item={item} indent={item.check !== undefined ? 108 : 78} />
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- 5 · Bookends

function Bookends({ items }: { items: Item[] }) {
  return (
    <div>
      <Legend />
      <div className="space-y-5">
        {days(items).map((day) => {
          const p = dayParts(day.date);
          return (
            <section key={day.date}>
              <div className="mb-2 flex items-center gap-3 px-1">
                <h3 className={`text-[11px] font-semibold uppercase tracking-[0.12em] ${muted}`}>
                  {p.weekday} {p.day} {p.month}
                </h3>
                <span className="h-px flex-1 bg-stroke dark:bg-dark-3" />
                <span className={`figure text-xs ${muted}`}>{signed(day.net)}</span>
              </div>
              <div className="space-y-1.5">
                {day.items.map((item) => {
                  const { t } = item;
                  return (
                    <div
                      key={t.id}
                      className={`relative overflow-hidden rounded-lg bg-white px-5 py-2.5 shadow-card dark:bg-dark-2 ${frame(item)}`}
                    >
                      <Stripe t={t} />
                      <span
                        aria-hidden
                        title={accountWithCard(t)}
                        className="absolute inset-y-0 right-0 w-[3px]"
                        style={{ backgroundColor: t.account.color }}
                      />
                      <div className="flex items-center gap-3">
                        {item.check !== undefined && <CheckBox checked={item.check} />}
                        <Logo t={t} size={36} />
                        <div className="min-w-0 flex-1">
                          <Name item={item} className="block font-medium" />
                          <div className={`flex items-center gap-2 text-xs ${muted}`}>
                            <span>
                              {t.category.name}
                              {t.time ? ` · ${t.time}` : ""}
                            </span>
                            <NoteText note={noteOf(item)} />
                          </div>
                          <Raw item={item} />
                        </div>
                        <Amount t={t} className="text-base" />
                      </div>
                      <Below item={item} indent={item.check !== undefined ? 78 : 48} />
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 6 · Eyebrow

function Eyebrow({ items, dark }: { items: Item[]; dark: boolean }) {
  return (
    <div className="space-y-6">
      {days(items).map((day) => {
        const p = dayParts(day.date);
        return (
          <section key={day.date}>
            <div className="mb-2.5 flex items-end justify-between px-1">
              <h3 className="font-display text-xl font-bold text-dark dark:text-white">
                {p.weekday}
                <span className={`ml-2 font-sans text-sm font-normal ${muted}`}>
                  {p.day} {p.month}
                </span>
              </h3>
              <span className={`text-xs ${muted}`}>
                <span className="figure text-sm text-dark dark:text-white">{plainAmount(day.spent)}</span> spent
              </span>
            </div>
            <div className="overflow-hidden rounded-xl bg-white shadow-card dark:bg-dark-2">
              {day.items.map((item, i) => {
                const { t } = item;
                return (
                  <div
                    key={t.id}
                    className={`relative px-5 py-4 pl-6 ${i ? "border-t border-stroke dark:border-dark-3" : ""} ${frame(item)}`}
                  >
                    <Stripe t={t} />
                    <div className="flex items-center gap-4">
                      {item.check !== undefined && <CheckBox checked={item.check} />}
                      <Logo t={t} size={44} />
                      <div className="min-w-0 flex-1">
                        <div
                          className="text-[10px] font-semibold uppercase leading-3 tracking-[0.14em]"
                          style={{ color: accountInk(t.account.color, dark) }}
                        >
                          {accountWithCard(t)}
                        </div>
                        <Name item={item} className="mt-1 block font-display text-base font-semibold" />
                        <div className={`mt-0.5 flex items-center gap-2 text-xs ${muted}`}>
                          <span>{t.category.name}</span>
                          <NoteText note={noteOf(item)} />
                        </div>
                        <Raw item={item} />
                      </div>
                      <Amount t={t} className="text-lg" />
                    </div>
                    <Below item={item} indent={item.check !== undefined ? 94 : 60} />
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- 7 · Timeline

function Timeline({ items }: { items: Item[] }) {
  return (
    <div>
      <Legend />
      <div className="relative pl-7">
        <span aria-hidden className="absolute bottom-2 left-[9px] top-2 w-0.5 bg-stroke dark:bg-dark-3" />
        {days(items).map((day) => (
          <section key={day.date} className="mb-5">
            <div className="relative mb-2 flex items-baseline gap-2">
              <span aria-hidden className="absolute -left-7 top-0.5 size-5 rounded-full border-2 border-stroke bg-gray-2 dark:border-dark-3 dark:bg-dark-bg" />
              <h3 className="text-sm font-semibold text-dark dark:text-white">{shortDay(day.date)}</h3>
              <span className={`text-xs ${muted}`}>spent {plainAmount(day.spent)}</span>
            </div>
            <div className="space-y-1.5">
              {day.items.map((item) => {
                const { t } = item;
                return (
                  <div key={t.id} className="relative">
                    <span
                      aria-hidden
                      title={accountWithCard(t)}
                      className="absolute -left-[23px] top-1/2 size-2.5 -translate-y-1/2 rounded-full ring-2 ring-gray-2 dark:ring-dark-bg"
                      style={{ backgroundColor: t.account.color }}
                    />
                    <div className={`relative overflow-hidden rounded-lg bg-white py-2.5 pl-4 pr-4 shadow-card dark:bg-dark-2 ${frame(item)}`}>
                      <Stripe t={t} />
                      <div className="flex items-center gap-4">
                        {item.check !== undefined && <CheckBox checked={item.check} />}
                        <span className="w-[110px] shrink-0 text-right">
                          <Amount t={t} className="text-base font-semibold" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <Name item={item} className="block font-medium" />
                          <div className={`flex items-center gap-2 text-xs ${muted}`}>
                            <span>
                              {t.category.name}
                              {t.time ? ` · ${t.time}` : ""}
                            </span>
                            <NoteText note={noteOf(item)} />
                          </div>
                          <Raw item={item} />
                        </div>
                        <Logo t={t} size={24} />
                      </div>
                      <Below item={item} indent={item.check !== undefined ? 160 : 126} />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 8 · Glyph

/** The account as a small icon in its colour (card, bank, wallet) with the card's last four or the short name. */
function AccountGlyph({ t, dark }: { t: SampleTransaction; dark: boolean }) {
  const Icon = { card: CreditCard, bank: Landmark, wallet: Wallet }[accountKind(t)];
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] ${muted}`} title={t.account.name}>
      <Icon className="size-3.5" style={{ color: accountInk(t.account.color, dark) } as CSSProperties} />
      {t.card ? t.card.last4 : shortAccount(t)}
    </span>
  );
}

function Glyph({ items, dark }: { items: Item[]; dark: boolean }) {
  return (
    <div className="space-y-5">
      {days(items).map((day) => (
        <section key={day.date}>
          <div className={`mb-2 flex items-center gap-3 text-xs ${muted}`}>
            <span className="h-px flex-1 bg-stroke dark:bg-dark-3" />
            <span>
              <span className="font-semibold text-dark dark:text-white">{shortDay(day.date)}</span> · {signed(day.net)}
            </span>
            <span className="h-px flex-1 bg-stroke dark:bg-dark-3" />
          </div>
          <div className="overflow-hidden rounded-xl bg-white shadow-card dark:bg-dark-2">
            {day.items.map((item, i) => {
              const { t } = item;
              return (
                <div
                  key={t.id}
                  className={`relative px-4 py-3 pl-5 ${i ? "border-t border-stroke dark:border-dark-3" : ""} ${frame(item)}`}
                >
                  <Stripe t={t} />
                  <div className="flex items-center gap-3.5">
                    {item.check !== undefined && <CheckBox checked={item.check} />}
                    <Logo t={t} size={48} />
                    <div className="min-w-0 flex-1">
                      <Name item={item} className="block font-semibold" />
                      <div className={`mt-0.5 flex items-center gap-2 text-xs ${muted}`}>
                        <span>{t.category.name}</span>
                        <NoteText note={noteOf(item)} />
                      </div>
                      <Raw item={item} />
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <Amount t={t} className="text-base" />
                      <AccountGlyph t={t} dark={dark} />
                    </div>
                  </div>
                  <Below item={item} indent={item.check !== undefined ? 94 : 62} />
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- views

const listItems = (): Item[] => SAMPLE_TRANSACTIONS.map((t) => ({ t }));

const stagedItems = (): Item[] =>
  SAMPLE_STAGED.map((s) => ({
    t: s.t,
    check: s.selected,
    dim: !s.selected,
    ring: s.state === "duplicate" ? "red" : undefined,
    needsLabel: s.state === "needs_label",
    raw: true,
    note: s.note
      ? {
          text: s.note,
          tone: stateTone(s.state),
          icon:
            s.state === "suggested" ? <Sparkles className="size-3" /> : s.state === "edited" ? <Pencil className="size-3" /> : undefined,
        }
      : s.state === "ready"
        ? null
        : undefined,
  }));

const reviewItems = (): Item[] =>
  SAMPLE_REVIEW.map((r) => ({
    t: r.t,
    check: r.selected,
    ring: r.selected ? "primary" : undefined,
    note: { text: reviewNote(r), tone: stateTone(r.state), icon: r.state === "reviewed" ? <Check className="size-3" /> : undefined },
    why: r.why,
    action: r.state === "to_review" ? "Mark reviewed" : r.state === "repayment" ? "Link to expense" : undefined,
  }));

const DESIGNS: Array<(props: { items: Item[]; dark: boolean }) => ReactNode> = [
  Badge,
  Statement,
  Calendar,
  Wallets,
  Bookends,
  Eyebrow,
  Timeline,
  Glyph,
];
export type Round2View = "list" | "staged" | "review";

export function TransactionStylesRound2({ design, view, dark }: { design: number; view: Round2View; dark: boolean }) {
  const setTheme = useThemeStore((s) => s.setTheme);
  useEffect(() => setTheme(dark ? "dark" : "light"), [dark, setTheme]);
  const index = Math.min(Math.max(design, 1), DESIGNS.length) - 1;
  const Design = DESIGNS[index];
  const items = view === "staged" ? stagedItems() : view === "review" ? reviewItems() : listItems();
  const staged = SAMPLE_STAGED.filter((s) => s.selected).length;
  const chosen = SAMPLE_REVIEW.filter((r) => r.selected).length;
  return (
    <div className="min-h-screen bg-gray-2 p-6 dark:bg-dark-bg">
      <div id="mock" className={`mx-auto ${view === "list" ? "w-[1100px]" : "w-[900px]"}`}>
        <p className={`mb-4 text-xs ${muted}`}>
          Round 2 · {index + 1} {ROUND2_NAMES[index]} · {view === "list" ? "Transactions" : view === "staged" ? "Staged import" : "Review"} · sample data
        </p>
        {view === "staged" && (
          <h2 className="mb-3 text-sm font-semibold text-dark dark:text-white">
            Citi Cash Back+ statement
            <span className={`ml-2 font-normal ${muted}`}>
              {SAMPLE_STAGED.length} rows · {staged} selected
            </span>
          </h2>
        )}
        {view === "review" && (
          <h2 className="mb-3 text-sm font-semibold text-dark dark:text-white">
            To review
            <span className={`ml-2 font-normal ${muted}`}>
              {SAMPLE_REVIEW.filter((r) => r.state !== "reviewed").length} waiting · {chosen} selected
            </span>
          </h2>
        )}
        <Design items={items} dark={dark} />
      </div>
    </div>
  );
}
