/**
 * Settings › Accounts & cards, shared by web and mobile: the account list
 * grouped by type, the words each row and page use, and the one Save of an
 * account's page (what it changes, worked out from the page's draft).
 */
import { CARD_NETWORKS, type Account, type AccountCard, type AccountType, type CardNetwork, type StatementCycleInfo } from "./accountTypes";
import { joinList, splitList, type SourceChannel, type SourceInput, type TransactionSource } from "./sourceTypes";
import type { SimplyGoCardRow, SimplyGoLink } from "./simplygo";

// ── The list ──────────────────────────────────────────────────────────────

export const ACCOUNT_GROUPS = [
  { key: "credit", title: "Credit cards", types: ["credit_card"] },
  { key: "bank", title: "Bank accounts", types: ["savings", "current"] },
  { key: "wallet", title: "Wallets and other", types: ["other"] },
] as const satisfies ReadonlyArray<{ key: string; title: string; types: readonly AccountType[] }>;

export type AccountGroup<A> = { key: string; title: string; accounts: A[] };

const byName = <A extends Pick<Account, "name">>(a: A, b: A) => a.name.localeCompare(b.name);

/**
 * New accounts to confirm first, then open accounts by type (groups without
 * accounts are left out), then archived ones.
 */
export function groupAccounts<A extends Pick<Account, "name" | "type" | "archived" | "autoCreated">>(accounts: A[]) {
  const open = accounts.filter((a) => !a.archived);
  const toConfirm = open.filter((a) => a.autoCreated).sort(byName);
  const kept = open.filter((a) => !a.autoCreated);
  const groups: AccountGroup<A>[] = ACCOUNT_GROUPS.map((group) => ({
    key: group.key,
    title: group.title,
    accounts: kept.filter((a) => (group.types as readonly string[]).includes(a.type)).sort(byName),
  }));
  const known = new Set<string>(ACCOUNT_GROUPS.flatMap((g) => g.types));
  // A type the apps don't know yet still shows, with the wallets.
  groups[groups.length - 1].accounts.push(...kept.filter((a) => !known.has(a.type)).sort(byName));
  return {
    toConfirm,
    groups: groups.filter((g) => g.accounts.length > 0),
    archived: accounts.filter((a) => a.archived).sort(byName),
  };
}

/** Sources the apps still show: alert emails. Phone-notification sources were dropped. */
export const emailSources = <S extends Pick<TransactionSource, "kind">>(sources: S[]) => sources.filter((s) => s.kind === "email");

/** "••3391" or "••3407 (Mum)". */
export const shortCard = (card: Pick<AccountCard, "last4" | "nickname">) =>
  `••${card.last4}${card.nickname?.trim() ? ` (${card.nickname.trim()})` : ""}`;

const ordinal = (day: number) => {
  const tens = day % 100;
  if (tens >= 11 && tens <= 13) return `${day}th`;
  return `${day}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[day % 10] ?? "th"}`;
};

/** "closes around the 6th", or "closes at month end". */
export const closingText = (cycle: Pick<StatementCycleInfo, "closingDay">) =>
  cycle.closingDay === "end" ? "closes at month end" : `closes around the ${ordinal(cycle.closingDay)}`;

/** "6 Jan" from YYYY-MM-DD. */
export const shortDate = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
};

/** The SimplyGo cards booked to an account. */
export const simplyGoCardsOn = (cards: SimplyGoCardRow[] | null | undefined, accountId: string) =>
  (cards || []).filter((c) => c.link?.accountId === accountId && !c.excluded);

/**
 * One line under an account in the list: its cards, when its statement
 * closes and how its entries arrive, e.g.
 * "••3391, ••3407 (Mum) · statement closes ~6th · alert emails · SimplyGo".
 */
export function accountRowSummary(
  account: Pick<Account, "id" | "cards" | "statementCycle" | "institution">,
  sources: Array<Pick<TransactionSource, "accountId" | "kind" | "enabled">>,
  simplyGoCards?: SimplyGoCardRow[] | null,
) {
  const parts: string[] = [];
  if (account.cards.length) parts.push(account.cards.map(shortCard).join(", "));
  const cycle = account.statementCycle;
  if (cycle) parts.push(cycle.closingDay === "end" ? "statement at month end" : `statement closes ~${ordinal(cycle.closingDay)}`);
  if (emailSources(sources).some((s) => s.accountId === account.id && s.enabled)) parts.push("alert emails");
  if (simplyGoCardsOn(simplyGoCards, account.id).length) parts.push(parts.length ? "SimplyGo" : "Journeys from SimplyGo");
  if (!parts.length) parts.push(account.institution || "Statements only");
  return parts.join(" · ");
}

// ── Rules for one account ─────────────────────────────────────────────────

export type RuleLike = {
  id: string;
  name: string;
  enabled: boolean;
  matchType: "always" | "description_contains";
  matchValue?: string | null;
  setLabel?: string | null;
  setCategoryName?: string | null;
  markInternal: boolean;
  accountIdentifier?: string | null;
  accountId?: string | null;
  account?: { id: string; name: string } | null;
  cardId?: string | null;
  card?: { id: string; last4: string | null } | null;
  hitCount?: number;
  undoneAt?: string | null;
};

/** Rules that only apply to this account or one of its cards. */
export function rulesFor<R extends RuleLike>(rules: R[], account: Pick<Account, "id" | "cards" | "identifiers">) {
  const cards = new Set(account.cards.map((c) => c.id));
  const identifiers = new Set(account.identifiers.map((i) => i.identifier));
  return rules.filter(
    (r) =>
      !r.undoneAt &&
      ((r.accountId ?? r.account?.id) === account.id ||
        (!!(r.cardId ?? r.card?.id) && cards.has((r.cardId ?? r.card?.id)!)) ||
        (!!r.accountIdentifier && identifiers.has(r.accountIdentifier))),
  );
}

/** A rule as a sentence: "Description has NETFLIX on ••8812 → Subscriptions, label "Netflix"". */
export function ruleSentence(rule: RuleLike) {
  const when = rule.matchType === "always" || !rule.matchValue ? "Everything" : `Description has ${rule.matchValue}`;
  const card = rule.card?.last4 ? ` on ••${rule.card.last4}` : "";
  const then = [
    rule.markInternal ? "Internal" : rule.setCategoryName || null,
    rule.setLabel ? `label "${rule.setLabel}"` : null,
  ].filter(Boolean);
  return `${when}${card} → ${then.length ? then.join(", ") : rule.name}`;
}

// ── The page's draft and its one Save ─────────────────────────────────────

/** A card id on the page: a saved card's id, or "new:<n>" for one added on the page. */
export const NEW_CARD = "new:";

export type CardDraft = { id: string; last4: string; network: CardNetwork | ""; nickname: string; removed?: boolean };
export type SenderDraft = {
  /** A saved source's id, or "new:<n>". */
  id: string;
  senders: string;
  /** The card it reports, or "" for the whole account. */
  cardId: string;
  identifiers: string;
  channel: SourceChannel;
  enabled: boolean;
  removed?: boolean;
};
/** How a SimplyGo card is booked from this page: "account", a card id, or "" for not on this account. */
export type SimplyGoDraft = Record<string, string>;

export type AccountDraft = {
  name: string;
  institution: string;
  type: AccountType;
  color: string;
  cards: CardDraft[];
  senders: SenderDraft[];
  identifiers: Array<{ id: string; identifier: string; removed?: boolean }>;
  simplyGo: SimplyGoDraft;
};

const simplyGoValue = (card: SimplyGoCardRow, accountId: string) =>
  card.link?.accountId === accountId ? card.link.cardId || "account" : "";

/** The page's starting values. */
export function draftOf(
  account: Account,
  sources: TransactionSource[],
  simplyGoCards?: SimplyGoCardRow[] | null,
): AccountDraft {
  return {
    name: account.name,
    institution: account.institution || "",
    type: account.type,
    color: account.color,
    cards: account.cards.map((c) => ({ id: c.id, last4: c.last4, network: c.network || "", nickname: c.nickname || "" })),
    senders: emailSources(sources)
      .filter((s) => s.accountId === account.id)
      .map((s) => ({
        id: s.id,
        senders: joinList(s.senders),
        cardId: s.cardId || "",
        identifiers: joinList(s.identifiers),
        channel: s.channel,
        enabled: s.enabled,
      })),
    identifiers: account.identifiers.map((i) => ({ id: i.id, identifier: i.identifier })),
    simplyGo: Object.fromEntries((simplyGoCards || []).map((c) => [c.id, simplyGoValue(c, account.id)])),
  };
}

/** SimplyGo cards the page offers: those on this account, and unlinked ones whose last 4 digits match one of its cards. */
export const simplyGoCardsFor = (cards: SimplyGoCardRow[] | null | undefined, accountId: string) =>
  (cards || []).filter((c) => !c.excluded && (c.link?.accountId === accountId || (!c.link && c.suggestion?.accountId === accountId)));

export type SaveStep =
  | { op: "updateAccount"; input: { name: string; institution: string | null; type: AccountType; color: string } }
  | { op: "removeIdentifier"; id: string }
  | { op: "addIdentifier"; identifier: string }
  | { op: "deleteCard"; id: string }
  | { op: "updateCard"; id: string; input: CardInput }
  | { op: "addCard"; key: string; input: CardInput }
  | { op: "deleteSource"; id: string }
  | { op: "updateSource"; id: string; input: Partial<SourceInput> }
  | { op: "createSource"; input: SourceInput }
  | { op: "linkSimplyGo"; id: string; link: SimplyGoLink };

export type CardInput = { last4: string; network: CardNetwork | null; nickname: string | null };

const cardInput = (c: CardDraft): CardInput => ({ last4: c.last4, network: c.network || null, nickname: c.nickname.trim() || null });

/** Why the draft can't be saved, or null. */
export function draftProblem(draft: AccountDraft): string | null {
  if (!draft.name.trim()) return "Give the account a name.";
  if (!/^#[\da-f]{6}$/i.test(draft.color)) return "Use a six-digit colour, such as #5750F1.";
  const cards = draft.cards.filter((c) => !c.removed);
  if (cards.some((c) => !/^\d{4}$/.test(c.last4))) return "Each card needs its last 4 digits.";
  const removed = new Set(draft.cards.filter((c) => c.removed).map((c) => c.id));
  for (const s of draft.senders.filter((s) => !s.removed)) {
    const senders = splitList(s.senders);
    if (!senders.length) return "Each email sender needs an address, such as alerts@bank.com.";
    const bad = senders.find((a) => !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(a));
    if (bad) return `${bad} isn't an email address.`;
    if (s.cardId && removed.has(s.cardId)) return "An email sender is on a card you're removing. Move it to the account first.";
  }
  for (const [, value] of Object.entries(draft.simplyGo))
    if (value && value !== "account" && removed.has(value)) return "A SimplyGo card is booked to a card you're removing.";
  return null;
}

/**
 * What Save does, in order: the account's details, its identifiers, its
 * cards (removed, changed, added), its email senders and its SimplyGo links.
 * Steps that name a new card ("new:<n>") get its id from the addCard step
 * before them.
 */
export function saveSteps(
  account: Account,
  sources: TransactionSource[],
  simplyGoCards: SimplyGoCardRow[] | null | undefined,
  draft: AccountDraft,
): SaveStep[] {
  const steps: SaveStep[] = [];
  const start = draftOf(account, sources, simplyGoCards);
  const details = { name: draft.name.trim(), institution: draft.institution.trim() || null, type: draft.type, color: draft.color };
  if (details.name !== account.name || details.institution !== (account.institution || null) || details.type !== account.type || details.color !== account.color)
    steps.push({ op: "updateAccount", input: details });

  for (const item of draft.identifiers) {
    const saved = start.identifiers.find((i) => i.id === item.id);
    if (saved && item.removed) steps.push({ op: "removeIdentifier", id: item.id });
    if (!saved && !item.removed && item.identifier.trim()) steps.push({ op: "addIdentifier", identifier: item.identifier.trim() });
  }

  for (const card of draft.cards) {
    const saved = start.cards.find((c) => c.id === card.id);
    if (saved && card.removed) steps.push({ op: "deleteCard", id: card.id });
    else if (saved && JSON.stringify(cardInput(saved)) !== JSON.stringify(cardInput(card)))
      steps.push({ op: "updateCard", id: card.id, input: cardInput(card) });
    else if (!saved && !card.removed) steps.push({ op: "addCard", key: card.id, input: cardInput(card) });
  }

  for (const sender of draft.senders) {
    const saved = start.senders.find((s) => s.id === sender.id);
    if (sender.removed) {
      if (saved) steps.push({ op: "deleteSource", id: sender.id });
      continue;
    }
    const input = {
      senders: splitList(sender.senders),
      cardId: sender.cardId || null,
      identifiers: splitList(sender.identifiers),
      channel: sender.channel,
      enabled: sender.enabled,
    };
    if (!saved) {
      steps.push({ op: "createSource", input: { kind: "email", accountId: account.id, ...input } });
      continue;
    }
    const before = {
      senders: splitList(saved.senders),
      cardId: saved.cardId || null,
      identifiers: splitList(saved.identifiers),
      channel: saved.channel,
      enabled: saved.enabled,
    };
    if (JSON.stringify(before) !== JSON.stringify(input))
      steps.push({ op: "updateSource", id: sender.id, input: input.cardId ? input : { ...input, accountId: account.id } });
  }

  for (const [id, value] of Object.entries(draft.simplyGo)) {
    if ((start.simplyGo[id] ?? "") === value) continue;
    if (!value) steps.push({ op: "linkSimplyGo", id, link: { action: "unlink" } });
    else if (value === "account") steps.push({ op: "linkSimplyGo", id, link: { action: "link_account", accountId: account.id } });
    else steps.push({ op: "linkSimplyGo", id, link: { action: "link", cardId: value } });
  }
  return steps;
}

/**
 * Runs Save's steps one by one with the platform's calls. A step naming a
 * card added on the page gets the new card's id. Stops at the first failure,
 * saying how many steps were saved before it.
 */
export async function runSaveSteps(
  steps: SaveStep[],
  run: (step: SaveStep) => Promise<{ cardId?: string } | void>,
) {
  const newCards = new Map<string, string>();
  const real = (id: string | null | undefined) => (id && id.startsWith(NEW_CARD) ? newCards.get(id) ?? null : id ?? null);
  let done = 0;
  for (const step of steps) {
    let resolved: SaveStep = step;
    if (step.op === "createSource" || step.op === "updateSource") {
      const cardId = real(step.input.cardId);
      resolved = { ...step, input: { ...step.input, cardId } } as SaveStep;
    }
    if (step.op === "linkSimplyGo" && step.link.action === "link")
      resolved = { ...step, link: { action: "link", cardId: real(step.link.cardId)! } };
    try {
      const result = await run(resolved);
      if (step.op === "addCard" && result && result.cardId) newCards.set(step.key, result.cardId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(done ? `${message} (the changes before it were saved)` : message);
    }
    done += 1;
  }
}

export const networkLabel = (network: string | null | undefined) => CARD_NETWORKS.find((n) => n.value === network)?.label;

/** How a SimplyGo card reads on the account page. */
export const simplyGoCardText = (card: SimplyGoCardRow) =>
  card.wallet ? `SimplyGo journeys on ${card.label}` : `SimplyGo journeys on ••${card.last4 ?? card.label}`;
