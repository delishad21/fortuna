"use client";

import type { WalletSummary } from "@/app/actions/trips";
import { walletCountNote } from "@/components/trips/TripWalletCashCard";
import { Button } from "@/components/ui/Button";
import { Wallet, WalletCards } from "lucide-react";

interface TripTransactionsSideRailProps {
  walletSummaries: WalletSummary[];
  onManageWallets: () => void;
  formatCurrencyValue: (value: number) => string;
}

/** The trip's wallets beside its transactions. Funding lives on the Funding tab. */
export function TripTransactionsSideRail({
  walletSummaries,
  onManageWallets,
  formatCurrencyValue,
}: TripTransactionsSideRailProps) {
  return (
    <aside className="lg:order-2 min-h-0 min-w-0 w-full max-w-full overflow-hidden overflow-x-hidden flex flex-col lg:h-[calc(100vh-11rem)] lg:w-[22rem] lg:max-w-[22rem] lg:flex-none">
      <div className="grid h-full min-h-0 min-w-0 flex-1 gap-4 overflow-x-hidden">
        <div className="min-h-0 min-w-0 w-full max-w-full flex flex-col gap-2">
          <div className="flex min-w-0 w-full max-w-full items-center justify-between gap-2 px-1">
            <h3 className="truncate text-sm font-semibold text-dark dark:text-white">
              Wallets
            </h3>
            <Button
              variant="secondary"
              size="sm"
              onClick={onManageWallets}
              leftIcon={<WalletCards className="h-4 w-4" />}
              className="shrink-0 whitespace-nowrap"
            >
              Manage
            </Button>
          </div>
          <div className="h-full w-full max-w-full overflow-y-auto overflow-x-hidden space-y-2 pr-1">
            {walletSummaries.length === 0 && (
              <div className="rounded-lg border border-dashed border-stroke dark:border-dark-3 px-3 py-4 text-sm text-dark-5 dark:text-dark-6">
                No wallets yet.
              </div>
            )}
            {walletSummaries.map((wallet) => (
              <div
                key={wallet.id}
                className="min-w-0 overflow-hidden rounded-lg border border-stroke dark:border-dark-3 px-3 py-2.5 bg-white dark:bg-dark-2"
                style={{
                  borderLeftWidth: 4,
                  borderLeftColor: wallet.color || "#ffffff",
                }}
              >
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex min-w-0 items-center gap-2">
                      <Wallet className="h-4 w-4 shrink-0 text-dark-5 dark:text-dark-6" />
                      <span className="truncate text-sm font-medium text-dark dark:text-white">
                        {wallet.name}
                      </span>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full border border-stroke px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-dark-5 dark:border-dark-3 dark:text-dark-6">
                    {wallet.currency}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                  {wallet.balances.length === 0 ? (
                    <span className="text-dark-5 dark:text-dark-6">No balance yet</span>
                  ) : (
                    wallet.balances.map((balance, index) => (
                      <span
                        key={`${wallet.id}:${balance.currency}:${index}`}
                        className={
                          balance.amount >= 0
                            ? "text-green"
                            : "text-red dark:text-red-light"
                        }
                      >
                        {formatCurrencyValue(balance.amount)} {balance.currency}
                      </span>
                    ))
                  )}
                </div>
                {walletCountNote(wallet) && (
                  <div className="mt-0.5 truncate text-[11px] text-dark-5 dark:text-dark-6">
                    {walletCountNote(wallet)}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}
