"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, Check, ChevronDown, ChevronLeft, ChevronRight, Merge, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { TextInput } from "@/components/ui/TextInput";
import { ColorSelect } from "@/components/ui/ColorSelect";
import { Select } from "@/components/ui/Select";
import { Checkbox } from "@/components/ui/Checkbox";
import { ImageUploadField } from "@/components/ui/ImageUploadField";
import { AccountAvatar } from "@/components/settings/accounts/AccountAvatar";
import { PaymentCardTile } from "@/components/ui/SolidCard";
import { useNoticeModal } from "@/components/settings/useNoticeModal";
import {
  addAccountIdentifier,
  addCard,
  confirmAccount,
  deleteAccount,
  deleteCard,
  getAccounts,
  mergeAccount,
  removeAccountIdentifier,
  setAccountImage,
  setCardImage,
  updateAccount,
  updateCard,
} from "@/app/actions/accounts";
import { createSource, deleteSource, getSourceSuggestions, getSources, updateSource } from "@/app/actions/sources";
import { getSimplyGoStatus, linkSimplyGoCard } from "@/app/actions/simplygo";
import type { ImportRule } from "@/app/actions/importRules";
import { ACCOUNT_TYPES, CARD_NETWORKS, autoCreatedFromDisplay, cardDisplay, type Account, type AccountType, type CardNetwork } from "@/lib/accountTypes";
import { joinList, type SourceChannel, type SourceSuggestion, type TransactionSource } from "@/lib/sourceTypes";
import type { SimplyGoStatus } from "@/lib/simplygo";
import {
  NEW_CARD,
  closingText,
  draftOf,
  draftProblem,
  ruleSentence,
  rulesFor,
  runSaveSteps,
  saveSteps,
  shortDate,
  simplyGoCardText,
  simplyGoCardsFor,
  type AccountDraft,
  type SaveStep,
} from "@/lib/accountPage";

const box = "rounded-xl border border-stroke bg-white p-4 shadow-card dark:border-stroke-dark dark:bg-gray-dark sm:p-5";
const heading = "text-sm font-semibold text-dark dark:text-white";
const muted = "text-xs text-dark-5 dark:text-dark-6";
/** An icon button on a payment-card tile, in the tile's text colour. */
const tileButton = "inline-flex h-8 w-8 items-center justify-center rounded-lg hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-current";
const removeButton =
  "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-dark-5 hover:bg-gray-2 hover:text-red dark:text-dark-6 dark:hover:bg-dark-2";

const networkOptions = [{ value: "", label: "No network" }, ...CARD_NETWORKS.map((n) => ({ value: n.value, label: n.label }))];
const channelOptions = [
  { value: "main", label: "Main" },
  { value: "backup", label: "Backup" },
];
const typeLabel = (type: AccountType) => ACCOUNT_TYPES.find((t) => t.value === type)?.label || "Other";
const entries = (count: number) => `${count} ${count === 1 ? "entry" : "entries"}`;

let nextKey = 0;
const newKey = () => `${NEW_CARD}${(nextKey += 1)}`;

function Section({ title, hint, action, children }: { title: string; hint?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={box}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className={heading}>{title}</h3>
          {hint && <p className={`${muted} mt-0.5`}>{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * One account's page in Settings › Accounts & cards: its cards, its statement
 * cycle, how its entries arrive (email senders, SimplyGo cards), the rules
 * scoped to it, and identifiers, image and colour under More. Everything on
 * it is saved with one Save; the image, Keep, Archive, Merge and Delete act
 * at once.
 */
export function AccountPage({
  initialAccount,
  accounts,
  initialSources,
  initialSimplyGo,
  rules,
}: {
  initialAccount: Account;
  accounts: Account[];
  initialSources: TransactionSource[];
  initialSimplyGo: SimplyGoStatus | null;
  rules: ImportRule[];
}) {
  const router = useRouter();
  const [account, setAccount] = useState(initialAccount);
  const [sources, setSources] = useState(initialSources);
  const [simplyGo, setSimplyGo] = useState(initialSimplyGo);
  const [draft, setDraft] = useState<AccountDraft>(() => draftOf(initialAccount, initialSources, initialSimplyGo?.cards));
  const [suggestions, setSuggestions] = useState<SourceSuggestion[]>([]);
  const [moreOpen, setMoreOpen] = useState(false);
  const [merging, setMerging] = useState(false);
  const [mergeInto, setMergeInto] = useState("");
  const [newIdentifier, setNewIdentifier] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [editingCards, setEditingCards] = useState<string[]>([]);
  const { showModal, modal } = useNoticeModal();

  const steps = useMemo(() => saveSteps(account, sources, simplyGo?.cards, draft), [account, sources, simplyGo, draft]);
  const problem = steps.length ? draftProblem(draft) : null;
  const dirty = steps.length > 0;
  const liveCards = draft.cards.filter((c) => !c.removed);
  const offeredSimplyGo = simplyGoCardsFor(simplyGo?.cards, account.id);
  const scopedRules = rulesFor(rules, account);
  const mergeTargets = accounts.filter((a) => a.id !== account.id && !a.archived);
  const shownSenders = draft.senders.filter((s) => !s.removed);
  const offered = suggestions.filter(
    (s) => s.accountId === account.id && !shownSenders.some((d) => d.senders.toLowerCase().includes(s.senders[0]?.toLowerCase())),
  );

  useEffect(() => {
    getSourceSuggestions()
      .then((list) => setSuggestions(list.filter((s) => s.kind === "email")))
      .catch(() => setSuggestions([]));
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const fail = (title: string, error: unknown) => showModal("error", title, error instanceof Error ? error.message : "Something went wrong");

  /** Reloads the account, its sources and SimplyGo, and starts the page again from them. */
  const reload = async () => {
    const [all, nextSources, nextSimplyGo] = await Promise.all([getAccounts({ includeArchived: true }), getSources(), getSimplyGoStatus()]);
    const next = all.find((a) => a.id === account.id);
    if (!next) {
      router.push("/settings/accounts");
      return;
    }
    setAccount(next);
    setSources(nextSources);
    setSimplyGo(nextSimplyGo.data ?? null);
    setDraft(draftOf(next, nextSources, nextSimplyGo.data?.cards));
    router.refresh();
  };

  const runStep = async (step: SaveStep): Promise<{ cardId?: string } | void> => {
    switch (step.op) {
      case "updateAccount":
        await updateAccount(account.id, step.input);
        return;
      case "removeIdentifier":
        await removeAccountIdentifier(step.id);
        return;
      case "addIdentifier":
        await addAccountIdentifier(account.id, step.identifier);
        return;
      case "deleteCard":
        await deleteCard(step.id);
        return;
      case "updateCard":
        await updateCard(step.id, step.input);
        return;
      case "addCard":
        return { cardId: (await addCard(account.id, step.input)).id };
      case "deleteSource":
        await deleteSource(step.id);
        return;
      case "updateSource":
        await updateSource(step.id, step.input);
        return;
      case "createSource":
        await createSource(step.input);
        return;
      case "linkSimplyGo": {
        const result = await linkSimplyGoCard(step.id, step.link);
        if (result.error) throw new Error(result.error);
        return;
      }
    }
  };

  const save = async () => {
    if (problem) return;
    setBusy("save");
    try {
      await runSaveSteps(steps, runStep);
      await reload();
    } catch (error) {
      fail("Couldn't save", error);
      await reload().catch(() => undefined);
    } finally {
      setBusy(null);
    }
  };

  /** Something that acts at once (not part of Save). */
  const act = async (key: string, title: string, work: () => Promise<unknown>, after?: () => void) => {
    setBusy(key);
    try {
      await work();
      if (after) after();
      else await reload();
    } catch (error) {
      fail(title, error);
    } finally {
      setBusy(null);
    }
  };

  const patch = (change: Partial<AccountDraft>) => setDraft((d) => ({ ...d, ...change }));
  const patchCard = (id: string, change: Partial<AccountDraft["cards"][number]>) =>
    setDraft((d) => ({ ...d, cards: d.cards.map((c) => (c.id === id ? { ...c, ...change } : c)) }));
  const patchSender = (id: string, change: Partial<AccountDraft["senders"][number]>) =>
    setDraft((d) => ({ ...d, senders: d.senders.map((s) => (s.id === id ? { ...s, ...change } : s)) }));
  const removeCard = (id: string) =>
    setDraft((d) => ({
      ...d,
      cards: id.startsWith(NEW_CARD) ? d.cards.filter((c) => c.id !== id) : d.cards.map((c) => (c.id === id ? { ...c, removed: true } : c)),
      // What was on the card moves to the whole account.
      senders: d.senders.map((s) => (s.cardId === id ? { ...s, cardId: "" } : s)),
      simplyGo: Object.fromEntries(Object.entries(d.simplyGo).map(([k, v]) => [k, v === id ? "account" : v])),
    }));
  const removeSender = (id: string) =>
    setDraft((d) => ({
      ...d,
      senders: id.startsWith(NEW_CARD) ? d.senders.filter((s) => s.id !== id) : d.senders.map((s) => (s.id === id ? { ...s, removed: true } : s)),
    }));
  const addSender = (from?: SourceSuggestion) =>
    setDraft((d) => ({
      ...d,
      senders: [
        ...d.senders,
        {
          id: newKey(),
          senders: from ? joinList(from.senders) : "",
          cardId: from?.cardId || "",
          identifiers: from ? joinList(from.identifiers) : "",
          channel: (from?.channel as SourceChannel) || "main",
          enabled: true,
        },
      ],
    }));

  const targetOptions = [
    { value: "", label: "Whole account" },
    ...liveCards.map((c) => ({ value: c.id, label: c.last4.length === 4 ? `Card ••${c.last4}` : "New card" })),
  ];
  const cycle = account.statementCycle;
  const busMrtInternal = !!simplyGo?.busMrt.internal && simplyGo.busMrt.accounts.some((a) => a.id === account.id);

  return (
    <div className="flex flex-col gap-4 pb-24">
      <div>
        <Link href="/settings/accounts" className="mb-2 inline-flex items-center gap-1 text-sm text-primary">
          <ChevronLeft className="size-4" />
          Accounts &amp; cards
        </Link>
        <div className="flex items-center gap-3">
          <AccountAvatar account={{ color: draft.color, imageUrl: account.imageUrl }} size={44} />
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold text-dark dark:text-white">{account.name}</h2>
            <p className="text-sm text-dark-5 dark:text-dark-6">
              {[typeLabel(account.type), account.institution, entries(account.transactionCount), account.archived ? "Archived" : null]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        </div>
      </div>

      {account.autoCreated && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-orange/50 bg-white p-4 shadow-card dark:bg-gray-dark">
          <p className="min-w-0 flex-1 text-sm text-dark dark:text-white">
            New account. {autoCreatedFromDisplay(account.autoCreatedFrom)}.
          </p>
          <Button variant="secondary" size="sm" disabled={!mergeTargets.length} onClick={() => setMerging(true)}>
            It&apos;s another account…
          </Button>
          <Button
            variant="primary"
            size="sm"
            leftIcon={<Check className="h-4 w-4" />}
            isLoading={busy === "keep"}
            disabled={!!busy}
            onClick={() => void act("keep", "Couldn't keep the account", () => confirmAccount(account.id))}
          >
            Keep as new
          </Button>
        </div>
      )}

      <Section title="Details">
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_10rem]">
          <TextInput aria-label="Name" label="Name" value={draft.name} maxLength={80} onChange={(e) => patch({ name: e.target.value })} />
          <TextInput
            aria-label="Bank or provider"
            label="Bank or provider"
            value={draft.institution}
            onChange={(e) => patch({ institution: e.target.value })}
            placeholder="e.g. UOB"
          />
          <Select
            label="Type"
            value={draft.type}
            options={ACCOUNT_TYPES.map((t) => ({ value: t.value, label: t.label }))}
            onChange={(type) => patch({ type: type as AccountType })}
            menuStrategy="fixed"
            menuPlacement="auto"
          />
        </div>
      </Section>

      <Section
        title="Cards"
        hint={account.type === "credit_card" ? "The cards on this credit card account, main and supplementary." : "Debit cards that draw on this account."}
        action={
          <Button
            variant="ghost"
            size="sm"
            leftIcon={<Plus className="h-4 w-4" />}
            onClick={() => patch({ cards: [...draft.cards, { id: newKey(), last4: "", network: "", nickname: "" }] })}
          >
            Add a card
          </Button>
        }
      >
        {liveCards.length ? (
          <ul className="grid gap-3 sm:grid-cols-2">
            {liveCards.map((card) => {
              const linked = simplyGo?.cards.some((sg) => sg.link?.cardId === card.id);
              // A new card opens with its fields; a saved one shows them on Edit.
              const editing = card.id.startsWith(NEW_CARD) || editingCards.includes(card.id);
              const digits = card.last4 || "new card";
              return (
                <li key={card.id} className="flex min-w-0 flex-col gap-2">
                  <PaymentCardTile color={draft.color} card={card}>
                    <div className="flex shrink-0 items-center gap-1">
                      {linked && <span className="mr-1 text-xs font-medium">SimplyGo linked</span>}
                      <button
                        type="button"
                        className={tileButton}
                        title={editing ? "Done editing" : "Edit card"}
                        aria-label={`Edit card ${digits}`}
                        aria-pressed={editing}
                        onClick={() =>
                          setEditingCards((ids) => (ids.includes(card.id) ? ids.filter((id) => id !== card.id) : [...ids, card.id]))
                        }
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button type="button" className={tileButton} title="Remove card" aria-label={`Remove card ${digits}`} onClick={() => removeCard(card.id)}>
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </PaymentCardTile>
                  {editing && (
                    <div className="grid grid-cols-[6rem_minmax(0,1fr)] gap-2">
                      <TextInput
                        aria-label="Last 4 digits"
                        value={card.last4}
                        inputMode="numeric"
                        maxLength={4}
                        placeholder="Last 4"
                        onChange={(e) => patchCard(card.id, { last4: e.target.value.replace(/\D/g, "").slice(0, 4) })}
                      />
                      <Select
                        value={card.network}
                        options={networkOptions}
                        onChange={(network) => patchCard(card.id, { network: network as CardNetwork | "" })}
                        menuStrategy="fixed"
                        menuPlacement="auto"
                      />
                      <TextInput
                        aria-label="Nickname"
                        value={card.nickname}
                        placeholder="Nickname, e.g. Apple Pay"
                        onChange={(e) => patchCard(card.id, { nickname: e.target.value })}
                        className="col-span-2"
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className={muted}>No cards.</p>
        )}
        {draft.cards.some((c) => c.removed) && (
          <p className={`${muted} mt-2`}>Removed cards are deleted when you save. Their entries stay on the account.</p>
        )}
      </Section>

      <Section title="Statements">
        {cycle ? (
          <div className="flex flex-col gap-1 text-sm text-dark dark:text-white">
            <p>
              {closingText(cycle).replace(/^c/, "C")}; next ~{shortDate(cycle.nextClosing)}
            </p>
            <p className={muted}>
              Last one closed {shortDate(cycle.latestClosing)} · {cycle.statements} {cycle.statements === 1 ? "statement" : "statements"} imported
            </p>
          </div>
        ) : (
          <p className={muted}>No statement imported yet. Fortuna learns when it closes from the first one.</p>
        )}
      </Section>

      <Section
        title="How entries arrive"
        hint="Alert emails Fortuna reads for this account, and SimplyGo journeys booked to it."
        action={
          <Button variant="ghost" size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={() => addSender()}>
            Add an email sender
          </Button>
        }
      >
        <ul className="flex flex-col divide-y divide-stroke dark:divide-stroke-dark">
          {shownSenders.map((sender) => (
            <li key={sender.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-dark dark:text-white">Alert emails from</span>
                <TextInput
                  aria-label="Sender address"
                  value={sender.senders}
                  placeholder="alerts@bank.com"
                  onChange={(e) => patchSender(sender.id, { senders: e.target.value })}
                  className="min-w-[200px] flex-1"
                />
                <label className="flex items-center gap-2 text-sm text-dark dark:text-white">
                  <Checkbox checked={sender.enabled} onChange={(enabled) => patchSender(sender.id, { enabled })} />
                  On
                </label>
                <button type="button" className={removeButton} title="Remove sender" aria-label="Remove sender" onClick={() => removeSender(sender.id)}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={sender.cardId}
                  options={targetOptions}
                  onChange={(cardId) => patchSender(sender.id, { cardId })}
                  size="sm"
                  menuStrategy="fixed"
                  menuPlacement="auto"
                  className="w-40"
                />
                <TextInput
                  aria-label="Text that ties an email to it"
                  value={sender.identifiers}
                  placeholder='Email says, e.g. "card ending 8812"'
                  onChange={(e) => patchSender(sender.id, { identifiers: e.target.value })}
                  className="min-w-[180px] flex-1"
                />
                <Select
                  value={sender.channel}
                  options={channelOptions}
                  onChange={(channel) => patchSender(sender.id, { channel: channel as SourceChannel })}
                  size="sm"
                  menuStrategy="fixed"
                  menuPlacement="auto"
                  className="w-28"
                />
              </div>
            </li>
          ))}
          {offeredSimplyGo.map((card) => (
            <li key={card.id} className="flex flex-wrap items-center gap-2 py-3 first:pt-0 last:pb-0">
              <span className="min-w-0 flex-1 text-sm text-dark dark:text-white">
                {simplyGoCardText(card)}
                {busMrtInternal && draft.simplyGo[card.id] ? <span className={muted}> (BUS/MRT charges marked Internal)</span> : null}
                {!card.link && <span className={muted}> · not linked yet</span>}
              </span>
              <Select
                value={draft.simplyGo[card.id] ?? ""}
                options={[{ value: "", label: card.link ? "Not on this account" : "Not linked" }, ...targetOptions.map((o) => (o.value ? o : { ...o, value: "account" }))]}
                onChange={(value) => patch({ simplyGo: { ...draft.simplyGo, [card.id]: value } })}
                size="sm"
                menuStrategy="fixed"
                menuPlacement="auto"
                className="w-44"
              />
            </li>
          ))}
        </ul>
        {!shownSenders.length && !offeredSimplyGo.length && (
          <p className={muted}>Nothing reaches Fortuna by itself yet: entries come from the statements you import.</p>
        )}
        {offered.length > 0 && (
          <div className="mt-3 flex flex-col gap-2 border-t border-stroke pt-3 dark:border-stroke-dark">
            {offered.map((s) => (
              <div key={s.key} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 text-sm text-dark-5 dark:text-dark-6">
                  {s.name} ({s.senders.join(", ")}): {s.why.charAt(0).toLowerCase() + s.why.slice(1)}.
                </span>
                <Button variant="secondary" size="sm" onClick={() => addSender(s)}>
                  Add
                </Button>
              </div>
            ))}
          </div>
        )}
        <p className={`${muted} mt-3`}>
          When a main and a backup sender report the same purchase, it&apos;s saved once. SimplyGo itself is set up in{" "}
          <Link href="/settings/connections" className="text-primary">
            Connections
          </Link>
          .
        </p>
      </Section>

      <Section
        title="Rules for this account"
        action={
          <Link href="/settings/rules" className="text-sm text-primary">
            Rules &amp; AI
          </Link>
        }
      >
        {scopedRules.length ? (
          <ul className="flex flex-col gap-1.5">
            {scopedRules.map((rule) => (
              <li key={rule.id} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <span className={rule.enabled ? "text-dark dark:text-white" : "text-dark-5 line-through dark:text-dark-6"}>{ruleSentence(rule)}</span>
                {!!rule.hitCount && <span className={muted}>used {rule.hitCount === 1 ? "once" : `${rule.hitCount} times`}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className={muted}>No rules only for this account. Rules for every account are in Rules &amp; AI.</p>
        )}
      </Section>

      <section className={box}>
        <button
          type="button"
          className="flex w-full items-center justify-between gap-3 text-left"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((value) => !value)}
        >
          <span>
            <span className={`${heading} block`}>Statement identifiers, image, colour</span>
            {!moreOpen && (
              <span className={`${muted} block truncate`}>
                {[draft.identifiers.filter((i) => !i.removed).map((i) => i.identifier).join(", "), account.imageUrl ? "Image" : null]
                  .filter(Boolean)
                  .join(" · ") || "More"}
              </span>
            )}
          </span>
          {moreOpen ? <ChevronDown className="size-4 text-dark-5" /> : <ChevronRight className="size-4 text-dark-5" />}
        </button>
        {moreOpen && (
          <div className="mt-4 flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <span className={heading}>Statement identifiers</span>
              <p className={muted}>Statements that print one of these import into this account.</p>
              <div className="flex flex-wrap gap-2">
                {draft.identifiers
                  .filter((i) => !i.removed)
                  .map((item) => (
                    <span
                      key={item.id}
                      className="inline-flex items-center gap-1 rounded-full border border-stroke py-1 pl-3 pr-1 text-sm text-dark dark:border-dark-3 dark:text-white"
                    >
                      {item.identifier}
                      <button
                        type="button"
                        aria-label={`Remove ${item.identifier}`}
                        className="rounded-full p-0.5 text-dark-5 hover:text-red dark:text-dark-6"
                        onClick={() =>
                          patch({
                            identifiers: item.id.startsWith(NEW_CARD)
                              ? draft.identifiers.filter((i) => i.id !== item.id)
                              : draft.identifiers.map((i) => (i.id === item.id ? { ...i, removed: true } : i)),
                          })
                        }
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  ))}
              </div>
              <form
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const value = newIdentifier.trim();
                  if (!value) return;
                  patch({ identifiers: [...draft.identifiers, { id: newKey(), identifier: value }] });
                  setNewIdentifier("");
                }}
              >
                <TextInput
                  aria-label="New identifier"
                  value={newIdentifier}
                  onChange={(e) => setNewIdentifier(e.target.value)}
                  placeholder="e.g. 4265-8812 as the statement prints it"
                  className="flex-1"
                />
                <Button type="submit" variant="secondary" size="sm" disabled={!newIdentifier.trim()}>
                  Add
                </Button>
              </form>
              {(() => {
                const owner = accounts.find(
                  (a) => a.id !== account.id && a.identifiers.some((i) => draft.identifiers.some((d) => !d.removed && d.id.startsWith(NEW_CARD) && d.identifier === i.identifier)),
                );
                return owner ? <p className="text-xs text-orange">An identifier you added is on {owner.name}; saving moves it and its entries here.</p> : null;
              })()}
            </div>

            <div className="flex flex-col gap-2">
              <span className={heading}>Colour</span>
              <ColorSelect value={draft.color} onChange={(color) => patch({ color })} />
            </div>

            <div className="flex flex-col gap-2">
              <span className={heading}>Image</span>
              <p className={muted}>Saved as soon as you choose it. Cards without their own image show this one.</p>
              <ImageUploadField
                imageUrl={account.imageUrl}
                fallback={<AccountAvatar account={account} size={48} />}
                onUpload={async (base64) => {
                  await setAccountImage(account.id, base64);
                  await reload();
                }}
                onRemove={async () => {
                  await setAccountImage(account.id, null);
                  await reload();
                }}
              />
              {account.cards.map((card) => (
                <div key={card.id} className="flex items-center gap-3">
                  <span className={`${muted} w-28`}>{cardDisplay(card)}</span>
                  <ImageUploadField
                    imageUrl={card.imageUrl}
                    canRemove={Boolean(card.imageId)}
                    size={36}
                    fallback={
                      <span className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-stroke text-xs text-dark-5 dark:border-dark-3 dark:text-dark-6">
                        {card.last4}
                      </span>
                    }
                    onUpload={async (base64) => {
                      await setCardImage(card.id, base64);
                      await reload();
                    }}
                    onRemove={async () => {
                      await setCardImage(card.id, null);
                      await reload();
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="ghost"
          size="sm"
          disabled={!!busy}
          leftIcon={account.archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
          onClick={() =>
            void act(account.archived ? "unarchive" : "archive", "Couldn't save", () => updateAccount(account.id, { archived: !account.archived }))
          }
        >
          {account.archived ? "Unarchive" : "Archive"}
        </Button>
        <Button variant="ghost" size="sm" disabled={!mergeTargets.length} leftIcon={<Merge className="h-4 w-4" />} onClick={() => setMerging((v) => !v)}>
          Merge into another account
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={!!busy}
          leftIcon={<Trash2 className="h-4 w-4" />}
          onClick={() =>
            showModal("warning", "Delete account", `Delete ${account.name}? An account with entries can't be deleted; archive or merge it instead.`, () =>
              void act("delete", "Couldn't delete", () => deleteAccount(account.id), () => router.push("/settings/accounts")),
            )
          }
        >
          Delete
        </Button>
      </div>
      {merging && (
        <div className={`${box} flex flex-wrap items-center gap-3`}>
          <Select
            value={mergeInto}
            options={mergeTargets.map((a) => ({ value: a.id, label: a.name, color: a.color }))}
            onChange={setMergeInto}
            placeholder="Merge into…"
            size="sm"
            menuStrategy="fixed"
            menuPlacement="auto"
            className="w-64"
          />
          <Button variant="secondary" size="sm" onClick={() => setMerging(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            isLoading={busy === "merge"}
            disabled={!!busy || !mergeInto}
            onClick={() =>
              void act("merge", "Couldn't merge", () => mergeAccount(account.id, mergeInto), () =>
                router.push(`/settings/accounts/${encodeURIComponent(mergeInto)}`),
              )
            }
          >
            Merge
          </Button>
          <p className={`${muted} w-full`}>Its cards, statement identifiers, email senders and entries move to that account, and this one is removed.</p>
        </div>
      )}

      {dirty && (
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-stroke bg-white p-3 shadow-card dark:border-stroke-dark dark:bg-gray-dark">
          <p className={`min-w-0 flex-1 text-sm ${problem ? "text-red" : "text-dark-5 dark:text-dark-6"}`}>{problem || "Unsaved changes"}</p>
          <Button
            variant="secondary"
            size="sm"
            disabled={!!busy}
            onClick={() => setDraft(draftOf(account, sources, simplyGo?.cards))}
          >
            Discard
          </Button>
          <Button variant="primary" size="sm" isLoading={busy === "save"} disabled={!!busy || !!problem} onClick={() => void save()}>
            Save
          </Button>
        </div>
      )}

      {modal}
    </div>
  );
}
