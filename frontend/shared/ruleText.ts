/**
 * Rules and learned patterns in plain words, shared by web and mobile Settings › Rules & AI.
 * A rule reads as one sentence: "UOB One Card ••4591: GRAB → Transport".
 */
import type { PublicRule } from "./reviewTypes";

/** The fields a rule's words need; loose, so a rule being edited fits too. */
type RuleText = {
  matchType: PublicRule["matchType"] | string;
  matchValue?: string | null;
  setCategoryName?: string | null;
  setLabel?: string | null;
  markInternal?: boolean;
  amountMin?: number | null;
  amountMax?: number | null;
  account?: PublicRule["account"] | null;
  accountIdentifier?: string | null;
  card?: PublicRule["card"] | null;
};

const money = (value: number) => `$${Number.isInteger(value) ? value : value.toFixed(2)}`;

/** Where the rule applies: "UOB One Card ••4591", "DBS Multiplier", or null for everywhere. */
export const ruleWhere = (rule: RuleText) => {
  const account = rule.account?.name ?? rule.accountIdentifier ?? null;
  const card = rule.card?.last4 ? `••${rule.card.last4}` : null;
  if (account && card) return `${account} ${card}`;
  return account ?? (card ? `Card ${card}` : null);
};

/** The amount qualifier: "$20 to $50", "$20 or more", "up to $50", or null. */
export const ruleAmountText = (rule: Pick<RuleText, "amountMin" | "amountMax">) =>
  rule.amountMin != null && rule.amountMax != null
    ? `${money(rule.amountMin)} to ${money(rule.amountMax)}`
    : rule.amountMin != null
      ? `${money(rule.amountMin)} or more`
      : rule.amountMax != null
        ? `up to ${money(rule.amountMax)}`
        : null;

/** What it matches: the description text, or "Everything" for a rule without one. */
export const ruleMatchText = (rule: Pick<RuleText, "matchType" | "matchValue">) =>
  rule.matchType === "always" ? "Everything" : rule.matchValue?.trim() || "…";

/**
 * What it sets: "Transport", "Internal", "Income, label “Salary”". Internal wins
 * over a category, as when rules apply (an internal entry keeps no category).
 */
export const ruleOutcomeText = (rule: Pick<RuleText, "setCategoryName" | "setLabel" | "markInternal">) =>
  [
    rule.markInternal ? "Internal" : rule.setCategoryName || null,
    rule.setLabel ? `label “${rule.setLabel}”` : null,
  ]
    .filter(Boolean)
    .join(", ") || "no change";

/** The parts of a rule's sentence, for screens that style the match text. */
export const ruleParts = (rule: RuleText) => {
  const amount = ruleAmountText(rule);
  return {
    where: ruleWhere(rule),
    match: ruleMatchText(rule),
    amount,
    outcome: ruleOutcomeText(rule),
  };
};

/** The whole rule as one sentence: "UOB One Card ••4591: GRAB, $20 or more → Transport". */
export const ruleSentence = (rule: RuleText) => {
  const { where, match, amount, outcome } = ruleParts(rule);
  return `${where ? `${where}: ` : ""}${match}${amount ? `, ${amount}` : ""} → ${outcome}`;
};

/** A name for a rule saved without one: its match and outcome. */
export const ruleDefaultName = (rule: RuleText) => `${ruleMatchText(rule)} → ${ruleOutcomeText(rule)}`;

/** A rule the assistant created by itself that nobody has kept or undone yet. */
export const ruleIsSuggestion = (rule: {
  origin?: PublicRule["origin"] | null;
  acknowledgedAt?: string | null;
  undoneAt?: string | null;
}) =>
  rule.origin === "assistant_detected" && !rule.acknowledgedAt && !rule.undoneAt;

/** "Used 12 times", "Used once", "Not used yet". */
export const ruleUsedText = (hits: number | null | undefined) =>
  !hits ? "Not used yet" : hits === 1 ? "Used once" : `Used ${hits} times`;

type RuleOverlap = {
  enabled: boolean;
  matchType: string;
  matchValue?: string | null;
  caseSensitive?: boolean;
  accountId?: string | null;
  cardId?: string | null;
  setCategoryName?: string | null;
  setLabel?: string | null;
  markInternal?: boolean;
  amountMin?: number | null;
  amountMax?: number | null;
};

/**
 * Whether two rules can match the same entry and set the same thing, so the
 * one higher in the list wins (rules apply in order; the first to set a value
 * keeps it). Only then does their order matter.
 */
export const rulesCompete = (a: RuleOverlap, b: RuleOverlap) => {
  if (!a.enabled || !b.enabled) return false;
  if (a.cardId && b.cardId && a.cardId !== b.cardId) return false;
  if (a.accountId && b.accountId && a.accountId !== b.accountId) return false;
  const lo = Math.max(a.amountMin ?? 0, b.amountMin ?? 0);
  const hi = Math.min(a.amountMax ?? Infinity, b.amountMax ?? Infinity);
  if (lo > hi) return false;
  if (a.matchType !== "always" && b.matchType !== "always") {
    const fold = (rule: RuleOverlap) => (rule.caseSensitive ? rule.matchValue || "" : (rule.matchValue || "").toLowerCase());
    const x = fold(a);
    const y = fold(b);
    if (!x || !y || (!x.includes(y) && !y.includes(x))) return false;
  }
  const decides = (rule: RuleOverlap) => rule.markInternal || !!rule.setCategoryName;
  return (decides(a) && decides(b)) || (!!a.setLabel && !!b.setLabel);
};

/** Whether any two rules in the list compete, so the list should say order matters. */
export const anyRulesCompete = (rules: RuleOverlap[]) =>
  rules.some((rule, i) => rules.slice(i + 1).some((other) => rulesCompete(rule, other)));

/** Sort orders for a list in its new order: 10, 20, 30… */
export const reorderedSortOrders = <T extends { id: string; sortOrder: number }>(rules: T[]) =>
  rules
    .map((rule, index) => ({ id: rule.id, sortOrder: (index + 1) * 10, changed: rule.sortOrder !== (index + 1) * 10 }))
    .filter((item) => item.changed)
    .map(({ id, sortOrder }) => ({ id, sortOrder }));

/** Moves one item of a list from one index to another. */
export const moveItem = <T>(items: T[], from: number, to: number) => {
  if (from === to || from < 0 || from >= items.length || to < 0 || to >= items.length) return items;
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
};

/** A learned pattern as the apps get it (data-service classification patterns). */
export interface LearnedPatternLike {
  status: "auto_apply" | "disabled" | "unresolved" | string;
  conflictCount: number;
}

export type LearnedState = "auto" | "conflicts" | "unclear" | "off";

/**
 * Where a learned pattern stands, in plain words:
 * - auto: used automatically;
 * - conflicts: past entries disagree, so it isn't trusted;
 * - unclear: seen often, but with no one answer;
 * - off: not used.
 */
export const learnedState = (pattern: LearnedPatternLike): LearnedState =>
  pattern.status === "auto_apply"
    ? "auto"
    : pattern.status === "unresolved"
      ? "unclear"
      : pattern.conflictCount > 0
        ? "conflicts"
        : "off";

export const LEARNED_STATE_LABELS: Record<LearnedState, string> = {
  auto: "Used automatically",
  conflicts: "Not trusted: conflicts",
  unclear: "Not trusted: no clear answer",
  off: "Not used",
};

/** The summary line of the learned section: "2 used automatically, 3 not trusted". */
export const learnedSummary = (patterns: LearnedPatternLike[]) => {
  const auto = patterns.filter((p) => learnedState(p) === "auto").length;
  const untrusted = patterns.filter((p) => ["conflicts", "unclear"].includes(learnedState(p))).length;
  if (patterns.length === 0) return "Nothing learned yet";
  return [`${auto} used automatically`, untrusted ? `${untrusted} not trusted` : null].filter(Boolean).join(", ");
};
