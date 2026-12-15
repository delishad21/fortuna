"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, ChevronRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { TextInput } from "@/components/ui/TextInput";
import { ColorSelect } from "@/components/ui/ColorSelect";
import { Select } from "@/components/ui/Select";
import { AccountAvatar } from "@/components/settings/accounts/AccountAvatar";
import { useNoticeModal } from "@/components/settings/useNoticeModal";
import { confirmAccount, createAccount, getAccounts, mergeAccount } from "@/app/actions/accounts";
import { ACCOUNT_TYPES, autoCreatedFromDisplay, type Account, type AccountType } from "@/lib/accountTypes";
import { accountRowSummary, groupAccounts } from "@/lib/accountPage";
import type { TransactionSource } from "@/lib/sourceTypes";
import type { SimplyGoCardRow } from "@/lib/simplygo";

const groupTitle = "label-caps text-dark-5 dark:text-dark-6";
const listBox =
  "overflow-hidden rounded-xl border border-stroke bg-white shadow-card dark:border-stroke-dark dark:bg-gray-dark divide-y divide-stroke dark:divide-stroke-dark";
const entries = (count: number) => `${count} ${count === 1 ? "entry" : "entries"}`;

/**
 * Settings › Accounts & cards: new accounts to confirm, then the accounts by
 * type. Each row says how its entries arrive and opens the account's page.
 */
export function AccountsSection({
  initialAccounts,
  sources,
  simplyGoCards,
}: {
  initialAccounts: Account[];
  sources: TransactionSource[];
  simplyGoCards: SimplyGoCardRow[];
}) {
  const router = useRouter();
  const [accounts, setAccounts] = useState<Account[]>(initialAccounts);
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const { showModal, modal } = useNoticeModal();
  const { toConfirm, groups, archived } = groupAccounts(accounts);

  const reload = async () => setAccounts(await getAccounts({ includeArchived: true }));
  const fail = (title: string, error: unknown) => showModal("error", title, error instanceof Error ? error.message : "Something went wrong");

  const row = (account: Account) => (
    <li key={account.id}>
      <Link
        href={`/settings/accounts/${encodeURIComponent(account.id)}`}
        className="flex items-center gap-3 px-4 py-3 hover:bg-gray-2 dark:hover:bg-dark-2"
      >
        <AccountAvatar account={account} size={32} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-dark dark:text-white">{account.name}</span>
          <span className="block truncate text-xs text-dark-5 dark:text-dark-6">
            {accountRowSummary(account, sources, simplyGoCards)}
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-dark-5" />
      </Link>
    </li>
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex justify-end">
        {!adding && (
          <Button variant="primary" size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>
            Add account
          </Button>
        )}
      </div>

      {adding && (
        <NewAccountForm
          onCancel={() => setAdding(false)}
          onCreated={(account) => router.push(`/settings/accounts/${encodeURIComponent(account.id)}`)}
          onError={(error) => fail("Couldn't add the account", error)}
        />
      )}

      {toConfirm.map((account) => (
        <ConfirmCard
          key={account.id}
          account={account}
          targets={groups.flatMap((g) => g.accounts)}
          onDone={reload}
          onError={(error) => fail("Couldn't save", error)}
        />
      ))}

      {groups.map((group) => (
        <section key={group.key} className="flex flex-col gap-2">
          <h3 className={groupTitle}>{group.title}</h3>
          <ul className={listBox}>{group.accounts.map(row)}</ul>
        </section>
      ))}

      {!groups.length && !toConfirm.length && (
        <p className="text-sm text-dark-5 dark:text-dark-6">No accounts yet. Add one, or import a statement and Fortuna adds its account.</p>
      )}

      {archived.length > 0 && (
        <section className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setShowArchived((value) => !value)}
            className={`${groupTitle} flex items-center gap-1 text-left`}
            aria-expanded={showArchived}
          >
            {showArchived ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            Archived ({archived.length})
          </button>
          {showArchived && <ul className={listBox}>{archived.map(row)}</ul>}
        </section>
      )}

      {modal}
    </div>
  );
}

/** An account Fortuna found on its own: keep it, or say it's one you already have. */
function ConfirmCard({
  account,
  targets,
  onDone,
  onError,
}: {
  account: Account;
  targets: Account[];
  onDone: () => Promise<void>;
  onError: (error: unknown) => void;
}) {
  const [merging, setMerging] = useState(false);
  const [targetId, setTargetId] = useState("");
  const [busy, setBusy] = useState(false);
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      await onDone();
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rounded-xl border border-orange/50 bg-white p-4 shadow-card dark:bg-gray-dark">
      <div className="flex flex-wrap items-center gap-3">
        <AccountAvatar account={account} size={32} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Link
              href={`/settings/accounts/${encodeURIComponent(account.id)}`}
              className="truncate text-sm font-medium text-dark hover:text-primary dark:text-white"
            >
              {account.name}
            </Link>
            <span className="rounded-full bg-orange/10 px-2 py-0.5 text-xs font-medium text-orange">New</span>
          </div>
          <div className="text-xs text-dark-5 dark:text-dark-6">
            {autoCreatedFromDisplay(account.autoCreatedFrom)} · {entries(account.transactionCount)}
          </div>
        </div>
        <Button variant="secondary" size="sm" disabled={busy || !targets.length} onClick={() => setMerging((value) => !value)}>
          It&apos;s another account…
        </Button>
        <Button
          variant="primary"
          size="sm"
          leftIcon={<Check className="h-4 w-4" />}
          isLoading={busy && !merging}
          disabled={busy}
          onClick={() => void act(() => confirmAccount(account.id))}
        >
          Keep as new
        </Button>
      </div>
      {merging && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Select
            value={targetId}
            options={targets.map((target) => ({ value: target.id, label: target.name, color: target.color }))}
            onChange={setTargetId}
            placeholder="Which account is it?"
            size="sm"
            menuStrategy="fixed"
            menuPlacement="auto"
            className="w-64"
          />
          <Button variant="secondary" size="sm" onClick={() => setMerging(false)}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" disabled={busy || !targetId} onClick={() => void act(() => mergeAccount(account.id, targetId))}>
            Move its entries there
          </Button>
          <p className="w-full text-xs text-dark-5 dark:text-dark-6">
            Its cards, statement identifiers and entries move to that account, and this one is removed.
          </p>
        </div>
      )}
    </div>
  );
}

function NewAccountForm({
  onCancel,
  onCreated,
  onError,
}: {
  onCancel: () => void;
  onCreated: (account: Account) => void;
  onError: (error: unknown) => void;
}) {
  const [draft, setDraft] = useState({ name: "", institution: "", type: "credit_card" as AccountType, color: "#5750F1" });
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try {
      onCreated(
        await createAccount({
          name: draft.name.trim(),
          institution: draft.institution.trim() || null,
          type: draft.type,
          color: draft.color,
        }),
      );
    } catch (error) {
      onError(error);
      setBusy(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-3 rounded-xl border border-stroke bg-white p-4 shadow-card dark:border-stroke-dark dark:bg-gray-dark"
      onSubmit={(event) => {
        event.preventDefault();
        if (draft.name.trim()) void create();
      }}
    >
      <h3 className={groupTitle}>New account</h3>
      <div className="flex flex-wrap items-center gap-3">
        <ColorSelect value={draft.color} onChange={(color) => setDraft({ ...draft, color })} />
        <TextInput
          aria-label="Name"
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          placeholder="Name, e.g. UOB One Card"
          maxLength={80}
          className="min-w-[160px] flex-1"
          autoFocus
        />
        <TextInput
          aria-label="Bank or provider"
          value={draft.institution}
          onChange={(e) => setDraft({ ...draft, institution: e.target.value })}
          placeholder="Bank, e.g. UOB"
          className="min-w-[140px] flex-1"
        />
        <Select
          value={draft.type}
          options={ACCOUNT_TYPES.map((option) => ({ ...option }))}
          onChange={(type) => setDraft({ ...draft, type: type as AccountType })}
          menuStrategy="fixed"
          menuPlacement="auto"
          className="w-40"
        />
      </div>
      <p className="text-xs text-dark-5 dark:text-dark-6">You add its cards and how its entries arrive on the next page.</p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" isLoading={busy} disabled={busy || !draft.name.trim()}>
          Add account
        </Button>
      </div>
    </form>
  );
}
