/**
 * The Analytics report's sums and groupings, for the web and the phone app:
 * the pace line, the category donut's slices and the comparison wording.
 */

/** Money in and out for one day (or month) of a report's series. */
export type FlowPoint = { key: string; totalIn: number; totalOut: number; net: number };

/** The data-service's category for a reimbursement's unlinked rest (REIMBURSEMENT_LEFTOVER_CATEGORY). */
export const REIMBURSEMENT_LEFTOVER_KEY = "__reimbursement_leftover__";

/** The key of the donut's grouped tail. */
export const OTHER_KEY = "__other__";

/** Round axis ticks from min to max: steps of 1, 2, 2.5 or 5 times a power of ten. */
export const niceTicks = (min: number, max: number) => {
  const low = Math.min(min, 0);
  const high = Math.max(max, 0);
  if (high - low <= 0) return undefined;
  const raw = (high - low) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((value) => value >= raw) ?? raw;
  const ticks: number[] = [];
  for (let value = Math.floor(low / step) * step; value < high + step; value += step) {
    ticks.push(Math.round(value * 100) / 100);
    if (value >= high) break;
  }
  return ticks;
};

export type PaceRow = {
  index: number;
  key: string;
  /** Running total of this period; null after `upTo`. */
  current: number | null;
  /** Running total of the previous period; null past its end. */
  previous: number | null;
  previousKey?: string;
};

/**
 * Running totals of this period and the previous one, aligned by position
 * (day 1 with day 1). The current line stops at `upTo` (today).
 */
export const paceRows = (
  current: FlowPoint[],
  previous: FlowPoint[],
  value: (point: FlowPoint) => number,
  upTo: string,
): PaceRow[] => {
  const length = Math.max(current.length, previous.length);
  let runningCurrent = 0;
  let runningPrevious = 0;
  return Array.from({ length }, (_, index) => {
    const now = current[index];
    const before = previous[index];
    if (now) runningCurrent += value(now);
    if (before) runningPrevious += value(before);
    return {
      index,
      key: now?.key ?? before?.key ?? String(index),
      current: now && now.key <= upTo ? runningCurrent : null,
      previous: before ? runningPrevious : null,
      previousKey: before?.key,
    };
  });
};

/**
 * Up to seven slices: all rows when there are seven or fewer, else the top six
 * and the rest to group as "Other". A selected row from the rest keeps its own slice.
 * Rows come largest first.
 */
export const splitTop = <T extends { key: string }>(rows: T[], selectedKey?: string | null) => {
  const head = rows.length > 7 ? rows.slice(0, 6) : rows;
  const tail = rows.slice(head.length);
  const pinned = tail.find((row) => row.key === selectedKey);
  return { shown: pinned ? [...head, pinned] : head, rest: tail.filter((row) => row !== pinned) };
};

/** The grouped tail's name: the one row's own name, else "Other (N)". */
export const otherName = (rest: Array<{ name: string }>) => (rest.length === 1 ? rest[0].name : `Other (${rest.length})`);

/**
 * What the period is compared with. A running period is compared with the
 * same days of the one before.
 */
export const comparisonWords = ({ sameDays, oneMonth }: { sameDays?: boolean; oneMonth: boolean }) => ({
  /** "vs same days last month" */
  suffix: sameDays
    ? oneMonth
      ? "vs same days last month"
      : "vs same days of the previous period"
    : oneMonth
      ? "vs last month"
      : "vs previous period",
  /** When the previous period had none. */
  none: sameDays
    ? `None in the same days ${oneMonth ? "last month" : "of the previous period"}`
    : `None ${oneMonth ? "last month" : "in the previous period"}`,
  /** For the small figures: "vs last month". */
  short: oneMonth ? "last month" : "previous period",
});
