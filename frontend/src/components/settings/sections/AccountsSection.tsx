"use client";

import { useState } from "react";
import { BellRing, WalletCards } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ManageAccountsModal } from "@/components/settings/ManageAccountsModal";
import { ManageSourcesModal } from "@/components/settings/ManageSourcesModal";
import { useNoticeModal } from "@/components/settings/useNoticeModal";
import { getAccounts } from "@/app/actions/accounts";
import { getSources } from "@/app/actions/sources";
import type { Account } from "@/lib/accountTypes";
import { sourceTitle, type TransactionSource } from "@/lib/sourceTypes";

const PREVIEW_CHIP_LIMIT = 4;

/** Settings › Accounts & cards: accounts with their cards, and the sources each one's entries come from. */
export function AccountsSection({
  initialAccounts,
  initialSources,
}: {
  initialAccounts: Account[];
  initialSources: TransactionSource[];
}) {
  const [accounts, setAccounts] = useState<Account[]>(initialAccounts);
  const [sources, setSources] = useState<TransactionSource[]>(initialSources);
  const [manageAccountsOpen, setManageAccountsOpen] = useState(false);
  const [manageSourcesOpen, setManageSourcesOpen] = useState(false);
  const { showModal, modal } = useNoticeModal();

  const reloadAccounts = async () => {
    setAccounts(await getAccounts({ includeArchived: true }));
    // Merged accounts and moved cards take their sources along.
    setSources(await getSources());
  };

  const reloadSources = async () => {
    setSources(await getSources());
  };

  const openAccounts = accounts.filter((account) => !account.archived);
  const accountsToReview = openAccounts.filter((account) => account.autoCreated);
  const accountPreview = openAccounts.slice(0, PREVIEW_CHIP_LIMIT);
  const accountRemaining = Math.max(openAccounts.length - PREVIEW_CHIP_LIMIT, 0);
  const enabledSources = sources.filter((source) => source.enabled);
  const sourcePreview = sources.slice(0, PREVIEW_CHIP_LIMIT);
  const sourceRemaining = Math.max(sources.length - PREVIEW_CHIP_LIMIT, 0);

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <WalletCards className="h-6 w-6 shrink-0 text-green" />
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-dark dark:text-white">Accounts</h3>
              <p className="text-sm text-dark-5 dark:text-dark-6 mt-1">
                Accounts, cards and statement identifiers.
              </p>
            </div>
          </div>
          <Button variant="primary" size="sm" onClick={() => setManageAccountsOpen(true)}>
            Manage
          </Button>
        </div>
        {accountsToReview.length > 0 && (
          <p className="mt-3 text-sm text-orange">
            {accountsToReview.length === 1
              ? "1 account needs review."
              : `${accountsToReview.length} accounts need review.`}
          </p>
        )}
        <div className="mt-4 flex max-h-[68px] flex-wrap gap-2 overflow-hidden text-sm text-dark-5 dark:text-dark-6">
          {accountPreview.map((account) => (
            <span
              key={account.id}
              className="inline-flex max-w-full items-center gap-2 rounded-full border border-stroke px-3 py-1 dark:border-dark-3"
            >
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: account.color }} />
              <span className="truncate">{account.name}</span>
            </span>
          ))}
          {openAccounts.length === 0 && <span>No accounts yet.</span>}
          {accountRemaining > 0 && (
            <span className="inline-flex items-center rounded-full border border-stroke px-3 py-1 dark:border-dark-3">
              +{accountRemaining} more
            </span>
          )}
        </div>
      </Card>

      <Card className="p-4 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <BellRing className="h-6 w-6 shrink-0 text-primary" />
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-dark dark:text-white">Sources</h3>
              <p className="text-sm text-dark-5 dark:text-dark-6 mt-1">
                Bank app notifications and alert emails the assistant watches.
              </p>
            </div>
          </div>
          <Button variant="primary" size="sm" onClick={() => setManageSourcesOpen(true)}>
            Manage
          </Button>
        </div>
        {sources.length > 0 && (
          <p className="mt-3 text-sm text-dark-5 dark:text-dark-6">
            {enabledSources.length} of {sources.length} enabled.
          </p>
        )}
        <div className="mt-4 flex max-h-[68px] flex-wrap gap-2 overflow-hidden text-sm text-dark-5 dark:text-dark-6">
          {sourcePreview.map((source) => (
            <span
              key={source.id}
              className="inline-flex max-w-full items-center gap-2 rounded-full border border-stroke px-3 py-1 dark:border-dark-3"
            >
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{
                  backgroundColor: source.enabled ? source.account.color : "transparent",
                  border: `1px solid ${source.account.color}`,
                }}
              />
              <span className="truncate">{sourceTitle(source)}</span>
            </span>
          ))}
          {sources.length === 0 && <span>No sources yet.</span>}
          {sourceRemaining > 0 && (
            <span className="inline-flex items-center rounded-full border border-stroke px-3 py-1 dark:border-dark-3">
              +{sourceRemaining} more
            </span>
          )}
        </div>
      </Card>

      <ManageAccountsModal
        isOpen={manageAccountsOpen}
        accounts={accounts}
        onClose={() => setManageAccountsOpen(false)}
        onChanged={reloadAccounts}
        onError={(title, message) => showModal("error", title, message)}
        onConfirm={(title, message, action) => showModal("warning", title, message, () => void action())}
      />

      <ManageSourcesModal
        isOpen={manageSourcesOpen}
        sources={sources}
        accounts={accounts}
        onClose={() => setManageSourcesOpen(false)}
        onChanged={reloadSources}
        onError={(title, message) => showModal("error", title, message)}
        onConfirm={(title, message, action) => showModal("warning", title, message, () => void action())}
      />

      {modal}
    </div>
  );
}
