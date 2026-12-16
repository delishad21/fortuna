"use client";

/**
 * Design exploration: where the amount sits on the Transactions page's
 * Calendar rows at desktop width. Today's row (idea 0) pins the amount to the
 * right edge of a full-width row; ideas 1–5 move it closer to the name. Rows
 * copy the live row's look (CalendarTransactionList) on the shared sample
 * data. Only the dev route /dev/transaction-amount renders this; nothing in
 * the app uses it.
 */

import { useEffect, type CSSProperties, type ReactNode } from "react";
import {
  ArrowLeftRight,
  ChevronDown,
  Link2,
  MoreHorizontal,
  Plane,
  Receipt,
} from "lucide-react";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { useThemeStore } from "@/lib/stores/themeStore";
import {
  amountOf,
  isIncome,
  originalText,
  plainAmount,
  sampleDays,
  SAMPLE_TRANSACTIONS,
  type SampleTransaction,
} from "../../../shared/dev/transactionSamples";
import {
  accountChipFill,
  accountChipText,
  categoryInk,
  dayParts,
  rowStripe,
} from "../../../shared/calendarDays";

const muted = "text-dark-5 dark:text-dark-6";
const internal = (t: SampleTransaction) => t.linkage?.type === "internal";

export const AMOUNT_IDEAS = [
  "Today",
  "Narrower list",
  "Amount column",
  "Amount after the name",
  "Dotted leader",
  "Amount tile",
] as const;

// ---------------------------------------------------------------- row parts

function Logo({ t }: { t: SampleTransaction }) {
  if (!t.logo)
    return (
      <CategoryIcon category={t.category} size={36} className="!rounded-full" />
    );
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/dev/transaction-styles/logos/${t.logo}.png`}
      alt=""
      className="size-9 shrink-0 rounded-full border border-stroke bg-white object-cover dark:border-dark-3"
    />
  );
}

/** "−12.40" / "+5,850.00": spending in the text colour, money in green, transfers grey. */
function Amount({
  t,
  className = "text-base sm:text-[17px]",
}: {
  t: SampleTransaction;
  className?: string;
}) {
  const tone = internal(t)
    ? muted
    : isIncome(t)
      ? "text-green dark:text-green-light"
      : "text-dark dark:text-white";
  return (
    <span className={`figure whitespace-nowrap ${tone} ${className}`}>
      {isIncome(t) ? "+" : internal(t) ? "" : "−"}
      {plainAmount(amountOf(t))}
    </span>
  );
}

function Original({ t }: { t: SampleTransaction }) {
  const text = originalText(t);
  if (!text) return null;
  const estimated = t.sgdAmountStatus === "estimated";
  return (
    <span
      className={`whitespace-nowrap text-[11px] ${estimated ? "text-amber-700 dark:text-amber-300" : muted}`}
    >
      {text}
      {estimated ? " · Estimated" : ""}
    </span>
  );
}

function Chip({ t }: { t: SampleTransaction }) {
  const text = accountChipText(t.account.name, t.card);
  return (
    <span
      title={t.account.name}
      className="inline-block max-w-[150px] truncate whitespace-nowrap rounded px-1.5 py-px text-[10px] font-semibold leading-4 text-white"
      style={{ backgroundColor: accountChipFill(t.account.color) }}
    >
      {text}
    </span>
  );
}

function Actions() {
  return (
    <div className={`flex shrink-0 flex-col items-center sm:flex-row ${muted}`}>
      <span className="rounded p-1.5">
        <MoreHorizontal className="size-4" />
      </span>
      <span className="rounded p-1.5">
        <ChevronDown className="size-4" />
      </span>
    </div>
  );
}

function Note({
  children,
  icon,
  amber = false,
}: {
  children: ReactNode;
  icon?: ReactNode;
  amber?: boolean;
}) {
  return (
    <span
      className={`inline-flex min-w-0 max-w-full items-center gap-1 ${amber ? "text-amber-700 dark:text-amber-300" : muted}`}
    >
      {icon}
      <span className="truncate">{children}</span>
    </span>
  );
}

const nameOf = (t: SampleTransaction) => t.label || t.description;

function Name({ t }: { t: SampleTransaction }) {
  return (
    <div className="truncate font-semibold text-dark dark:text-white">
      {nameOf(t)}
    </div>
  );
}

/** The bank's text, then the category in its colour and the row's notes, as on the live row. */
function Sublines({ t }: { t: SampleTransaction }) {
  const linkage = t.linkage?.type;
  return (
    <>
      {t.description !== t.label && (
        <div className={`mt-0.5 truncate text-xs ${muted}`}>
          {t.description}
        </div>
      )}
      <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-(--cal-ink) dark:text-(--cal-ink-dark)">
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full bg-(--cal-ink) dark:bg-(--cal-ink-dark)"
          />
          <span className="truncate">{t.category.name}</span>
        </span>
        {linkage === "internal" && (
          <Note icon={<ArrowLeftRight className="size-3" />}>
            Internal transfer
          </Note>
        )}
        {linkage === "reimbursement" && t.category.name !== "Reimbursement" && (
          <Note icon={<Receipt className="size-3" />}>Reimbursement</Note>
        )}
        {linkage === "reimbursed" && (
          <Note icon={<Link2 className="size-3" />}>Reimbursed</Note>
        )}
        {t.reviewStatus === "to_review" && <Note amber>To review</Note>}
        {t.statementStatus?.state === "missing" && (
          <Note amber>Not on its statement</Note>
        )}
        {t.reimbursable && <Note>Reimbursable</Note>}
        {t.trip && (
          <span className="inline-flex shrink-0 items-center gap-1 text-primary dark:text-[#9A91FF]">
            <Plane className="size-3" />
            Trip: {t.trip.name}
          </span>
        )}
      </div>
    </>
  );
}

/** The row's frame: separator, category stripe, padding and hover, as on the live row. */
function Frame({
  t,
  first,
  children,
}: {
  t: SampleTransaction;
  first: boolean;
  children: ReactNode;
}) {
  const colours = {
    "--cal-ink": categoryInk(t.category, false),
    "--cal-ink-dark": categoryInk(t.category, true),
  } as CSSProperties;
  return (
    <div
      style={colours}
      className={`relative ${first ? "" : "border-t border-stroke dark:border-dark-3"}`}
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 z-[1] w-[5px]"
        style={{ backgroundColor: rowStripe(t.category) }}
      />
      <div className="flex items-center gap-2 py-3 pl-3.5 pr-1 hover:bg-gray-1 dark:hover:bg-dark-3/50 sm:gap-3.5 sm:py-3.5 sm:pl-5 sm:pr-3">
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the ideas

type Row = (props: { t: SampleTransaction; phone: boolean }) => ReactNode;

/** 0 and 1: today's row; the amount and chip stacked at the right edge. */
const TodayRow: Row = ({ t }) => (
  <>
    <Logo t={t} />
    <div className="min-w-0 flex-1">
      <Name t={t} />
      <Sublines t={t} />
    </div>
    <div className="flex shrink-0 flex-col items-end gap-1">
      <Amount t={t} />
      <Original t={t} />
      <Chip t={t} />
    </div>
    <Actions />
  </>
);

/** 2: a fixed text column, then a fixed amount column; chip and actions at the far right. */
const ColumnRow: Row = ({ t, phone }) => {
  if (phone) return <TodayRow t={t} phone />;
  return (
    <>
      <Logo t={t} />
      <div className="w-[360px] min-w-0 shrink-0">
        <Name t={t} />
        <Sublines t={t} />
      </div>
      <div className="flex w-[120px] shrink-0 flex-col items-end gap-0.5">
        <Amount t={t} />
        <Original t={t} />
      </div>
      <div className="min-w-0 flex-1" />
      <Chip t={t} />
      <Actions />
    </>
  );
};

/** 3: the amount on the first line, right after the name. */
const InlineRow: Row = ({ t, phone }) => (
  <>
    <Logo t={t} />
    <div className="min-w-0 flex-1">
      <div className="flex min-w-0 items-baseline gap-2.5">
        <span className="min-w-0 truncate font-semibold text-dark dark:text-white">
          {nameOf(t)}
        </span>
        <Amount t={t} className="shrink-0 text-[15px] font-semibold" />
        {!phone && <Original t={t} />}
      </div>
      <Sublines t={t} />
      {phone && (
        <div className="mt-1 flex items-center gap-2">
          <Chip t={t} />
          <Original t={t} />
        </div>
      )}
    </div>
    {!phone && <Chip t={t} />}
    <Actions />
  </>
);

/** 4: a faint dotted line from the name to the amount at the right; today's row on a phone. */
const LeaderRow: Row = ({ t, phone }) =>
  phone ? (
    <TodayRow t={t} phone />
  ) : (
    <>
      <Logo t={t} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="min-w-0 truncate font-semibold text-dark dark:text-white">
            {nameOf(t)}
          </span>
          <span
            aria-hidden
            className="min-w-6 flex-1 -translate-y-1 border-b-2 border-dotted border-stroke dark:border-dark-4"
          />
          <Amount t={t} />
        </div>
        <div className="flex min-w-0 items-start gap-3">
          <div className="min-w-0 flex-1">
            <Sublines t={t} />
          </div>
          <div className="mt-1 flex shrink-0 flex-col items-end gap-1">
            <Original t={t} />
            <Chip t={t} />
          </div>
        </div>
      </div>
      <Actions />
    </>
  );

/** 5: the amount in a small tile right after the logo, before the name. */
const TileRow: Row = ({ t, phone }) => (
  <>
    <Logo t={t} />
    <div
      className={`flex shrink-0 flex-col items-end justify-center rounded-md bg-gray-1 px-2.5 py-1.5 dark:bg-dark-3 ${
        phone ? "w-[84px]" : "w-[112px]"
      }`}
    >
      <Amount t={t} className={phone ? "text-sm" : "text-base"} />
      <Original t={t} />
    </div>
    <div className="min-w-0 flex-1">
      <Name t={t} />
      <Sublines t={t} />
      {phone && (
        <div className="mt-1">
          <Chip t={t} />
        </div>
      )}
    </div>
    {!phone && <Chip t={t} />}
    <Actions />
  </>
);

const ROWS: Row[] = [
  TodayRow,
  TodayRow,
  ColumnRow,
  InlineRow,
  LeaderRow,
  TileRow,
];

// ---------------------------------------------------------------- the list

const days = sampleDays(SAMPLE_TRANSACTIONS);

function DayBlock({ date, net }: { date: string; net: number }) {
  const p = dayParts(date);
  const tone =
    net < 0
      ? "text-red dark:text-red-light"
      : net > 0
        ? "text-green dark:text-green-light"
        : muted;
  return (
    <div className="w-12 shrink-0 pt-2 text-center sm:w-[76px]">
      <div className="font-display text-2xl font-bold leading-none text-dark dark:text-white sm:text-[28px]">
        {p.day}
      </div>
      <div
        className={`mt-1 text-[10px] font-semibold uppercase tracking-wider sm:text-[11px] ${muted}`}
      >
        {p.weekday}
        <span className="hidden sm:inline"> · {p.month}</span>
        <span className="block sm:hidden">{p.month}</span>
      </div>
      <div
        className={`figure mt-2 whitespace-nowrap text-[10px] font-semibold sm:text-xs ${tone}`}
      >
        {net < 0 ? "−" : "+"}
        {plainAmount(net)}
      </div>
    </div>
  );
}

function List({ idea, phone }: { idea: number; phone: boolean }) {
  const RowOf = ROWS[idea];
  return (
    <div className="space-y-4">
      {days.map((day) => (
        <section key={day.date} className="flex gap-1.5 sm:gap-4">
          <DayBlock date={day.date} net={day.net} />
          <div className="min-w-0 flex-1 overflow-hidden rounded-xl bg-white shadow-card dark:bg-dark-2">
            {day.rows.map((t, index) => (
              <Frame key={t.id} t={t} first={index === 0}>
                <RowOf t={t} phone={phone} />
              </Frame>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Idea 1's side panel: the month so far, from the rows on the page. */
function MonthPanel() {
  const rows = SAMPLE_TRANSACTIONS.filter((t) => !internal(t));
  const spent = rows.reduce((sum, t) => sum + Number(t.amountOut || 0), 0);
  const earned = rows.reduce((sum, t) => sum + Number(t.amountIn || 0), 0);
  const byCategory = new Map<
    string,
    { name: string; color: string; total: number }
  >();
  for (const t of rows) {
    if (!t.amountOut) continue;
    const entry = byCategory.get(t.category.id) ?? {
      name: t.category.name,
      color: t.category.color,
      total: 0,
    };
    entry.total += Number(t.amountOut);
    byCategory.set(t.category.id, entry);
  }
  const top = [...byCategory.values()]
    .sort((a, b) => b.total - a.total)
    .slice(0, 4);
  return (
    <aside className="sticky top-6 w-[200px] shrink-0 self-start rounded-xl bg-white p-4 shadow-card dark:bg-dark-2">
      <div
        className={`text-[11px] font-semibold uppercase tracking-wider ${muted}`}
      >
        13–15 Dec
      </div>
      <div className="mt-3 text-xs text-dark-5 dark:text-dark-6">Spent</div>
      <div className="figure text-xl text-dark dark:text-white">
        −{plainAmount(spent)}
      </div>
      <div className="mt-2 text-xs text-dark-5 dark:text-dark-6">Money in</div>
      <div className="figure text-xl text-green dark:text-green-light">
        +{plainAmount(earned)}
      </div>
      <div className="mt-4 space-y-1.5 border-t border-stroke pt-3 text-xs dark:border-dark-3">
        {top.map((c) => (
          <div key={c.name} className="flex items-center gap-2">
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: c.color }}
            />
            <span className="min-w-0 flex-1 truncate text-dark dark:text-white">
              {c.name}
            </span>
            <span className={`figure ${muted}`}>{plainAmount(c.total)}</span>
          </div>
        ))}
      </div>
    </aside>
  );
}

/**
 * The list area of the Transactions page at a 1440 px window (1106 px beside
 * the sidebar), or a 390 px phone.
 */
export function AmountPlacement({
  idea,
  dark,
  phone,
}: {
  idea: number;
  dark: boolean;
  phone: boolean;
}) {
  const setTheme = useThemeStore((s) => s.setTheme);
  useEffect(() => setTheme(dark ? "dark" : "light"), [dark, setTheme]);
  const index = Math.min(Math.max(idea, 0), AMOUNT_IDEAS.length - 1);
  return (
    <div className="min-h-screen bg-gray-2 p-6 dark:bg-dark-bg">
      <div
        id="mock"
        className={`mx-auto ${phone ? "w-[390px] px-3" : "w-[1106px]"}`}
      >
        <p className={`mb-4 text-xs ${muted}`}>
          {index} {AMOUNT_IDEAS[index]} ·{" "}
          {phone ? "phone width" : "desktop, 1440 px window"} · sample data
        </p>
        {index === 1 && !phone ? (
          <div className="flex gap-6">
            <div className="w-[880px] shrink-0">
              <List idea={index} phone={phone} />
            </div>
            <MonthPanel />
          </div>
        ) : (
          <List idea={index} phone={phone} />
        )}
      </div>
    </div>
  );
}
