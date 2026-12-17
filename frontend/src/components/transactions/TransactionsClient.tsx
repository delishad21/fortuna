"use client";
import { EmptyState } from "@/components/ui/EmptyState";
import { EMPTY } from "@/lib/glossary";
import Link from "next/link";
import { accountDisplayMap } from "@/lib/accounts";

import { useCallback, useEffect, useRef, useState } from "react";
import { TransactionFilters } from "@/components/transactions/TransactionFilters";
import { TransactionFilterPanel } from "@/components/transactions/TransactionFilterPanel";
import type { Account } from "@/lib/accountTypes";
import {
  EMPTY_TX_FILTERS,
  parseTxFilters,
  transactionsHref,
  txFilterSearch,
  txFiltersActive,
  type TxFilters,
  type TxSummary,
} from "@/lib/transactionFilters";
import { TRANSACTIONS_PER_PAGE, webListQuery } from "@/lib/transactionList";
import { Pagination } from "@/components/transactions/Pagination";
import { CalendarTransactionList } from "@/components/transactions/CalendarTransactionList";
import {
  Loader2,
  AlertCircle,
  Receipt,
  MoreHorizontal,
  Trash2,
  Download,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Checkbox } from "@/components/ui/Checkbox";
import { Select } from "@/components/ui/Select";
import { TextInput } from "@/components/ui/TextInput";
import { Button } from "@/components/ui/Button";
import { DatePicker } from "@/components/ui/DatePicker";
import { EditTransactionModal } from "@/components/transactions/EditTransactionModal";
import { ReimbursableEditor } from "@/components/reimbursables/ReimbursableEditor";
import { clearTransactionsReimbursable, setTransactionsReimbursable } from "@/app/actions/reimbursables";
import { AddCategoryModal } from "@/components/ui/AddCategoryModal";
import {
  bulkDeleteTransactionsByFilter,
  bulkDeleteTransactionsByIds,
  bulkUpdateTransactionsByFilter,
  bulkUpdateTransactionsByIds,
  deleteTransaction,
  exportTransactionsCsv,
  getTransactions,
  setTransactionsReviewStatus,
  splitTransaction,
  updateTransaction,
} from "@/app/actions/transactions";
import { createCategory } from "@/app/actions/categories";
import { getReviewQueue } from "@/app/actions/review";
import type { StatementStatus } from "@/lib/entrySource";
import type { CardNetwork } from "@/lib/accountTypes";

interface Transaction {
  id: string;
  date: string;
  description: string;
  label?: string;
  amountIn: number | null;
  amountOut: number | null;
  balance: number | null;
  currency?: string | null;
  accountIdentifier?: string | null;
  entrySource?: string | null;
  reconciled?: boolean | null;
  reconciledAt?: string | null;
  statementStatus?: StatementStatus | null;
  reviewStatus?: string | null;
  reviewReasons?: string[] | null;
  imageId?: string | null;
  account?: { id: string; name: string; color: string } | null;
  card?: { id: string; last4: string; network: CardNetwork | null; nickname: string | null } | null;
  category?: {
    id: string;
    name: string;
    color: string;
    icon?: string | null;
  };
  tripFundings?: Array<{
    id: string;
    trip: { id: string; name: string };
  }>;
  tripEntries?: Array<{
    id: string;
    type: string;
    trip: { id: string; name: string };
  }>;
  linkedTransactions?: {
    reimburses: Array<{
      id: string;
      date: string;
      label?: string | null;
      description: string;
      amountIn: number | null;
      amountOut: number | null;
      reimbursementAmount?: number | null;
    }>;
    reimbursedBy: Array<{
      id: string;
      date: string;
      label?: string | null;
      description: string;
      amountIn: number | null;
      amountOut: number | null;
      reimbursementAmount?: number | null;
    }>;
  };
  metadata?: Record<string, any>;
  linkage?: {
    type: "internal" | "reimbursement" | "reimbursed";
    reimbursesAllocations?: Array<{
      transactionId?: string;
      pendingBatchIndex?: number;
      amount: number;
    }>;
    reimbursedByAllocations?: Array<{
      transactionId: string;
      amount: number;
    }>;
    autoDetected?: boolean;
    detectionReason?: string;
  } | null;
}

interface Category {
  id: string;
  name: string;
  color: string;
  icon?: string | null;
}

interface AccountNumber {
  id: string;
  accountIdentifier: string;
  color: string;
}

/** Why `entry=` couldn't open its entry: the filters leave it out, or there's no such entry. */
export type EntryNotice = "outside" | "missing";

interface TransactionsClientProps {
  /** The filters from the URL. */
  initialFilters: TxFilters;
  initialPage: number;
  initialTransactions: Transaction[];
  initialTotal: number;
  initialSummary: TxSummary | null;
  /** Entries in To review: outside this list until reviewed. */
  initialWaitingForReview?: number;
  /** The entry `entry=` named, on this page: opened, scrolled to and highlighted. */
  focusEntryId?: string | null;
  entryNotice?: { kind: EntryNotice; id: string } | null;
  categories: Category[];
  accountNumbers: AccountNumber[];
  /** Accounts with their cards, for the filter panel and chips. */
  accounts: Account[];
  availableYears: number[];
}

export function TransactionsClient({
  initialFilters,
  initialPage,
  initialTransactions,
  initialTotal,
  initialSummary,
  initialWaitingForReview = 0,
  focusEntryId = null,
  entryNotice = null,
  categories,
  accountNumbers,
  accounts,
  availableYears,
}: TransactionsClientProps) {
  const [waitingForReview, setWaitingForReview] = useState(initialWaitingForReview);
  const [transactions, setTransactions] =
    useState<Transaction[]>(initialTransactions);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [showBulkMenu, setShowBulkMenu] = useState(false);
  const bulkMenuRef = useRef<HTMLDivElement>(null);

  // Edit modal state
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] =
    useState<Transaction | null>(null);
  const [isAddCategoryModalOpen, setIsAddCategoryModalOpen] = useState(false);
  const [localCategories, setLocalCategories] =
    useState<Category[]>(categories);

  // Pagination
  const itemsPerPage = TRANSACTIONS_PER_PAGE;
  const [currentPage, setCurrentPage] = useState(initialPage);
  const [totalItems, setTotalItems] = useState(initialTotal);
  const totalPages = Math.max(1, Math.ceil(totalItems / itemsPerPage));
  const [summary, setSummary] = useState<TxSummary | null>(initialSummary);

  // Filters: the URL holds them (see lib/transactionFilters.ts), so Back,
  // refresh and bookmarks keep them.
  const [filters, setFilters] = useState<TxFilters>(initialFilters);
  const [panelOpen, setPanelOpen] = useState(false);
  // The entry a link opened; cleared once the list changes.
  const [focusId, setFocusId] = useState<string | null>(focusEntryId);
  const [notice, setNotice] = useState(entryNotice);

  // Bulk selection
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [allFilteredSelected, setAllFilteredSelected] = useState(false);
  const [deselectedIds, setDeselectedIds] = useState<Set<string>>(new Set());
  const [bulkCategoryId, setBulkCategoryId] = useState("");
  const [bulkDate, setBulkDate] = useState("");
  const [bulkReimbursable, setBulkReimbursable] = useState(false);

  const accountNameMap = accountDisplayMap(accountNumbers);
  const accountColorMap = accountNumbers.reduce<Record<string, string>>(
    (acc, account) => {
      acc[account.accountIdentifier] = account.color;
      return acc;
    },
    {},
  );

  // Modal state
  const [modalState, setModalState] = useState<{
    isOpen: boolean;
    type: "success" | "error" | "warning" | "info";
    title: string;
    message: string;
    onConfirm?: () => void;
  }>({
    isOpen: false,
    type: "info",
    title: "",
    message: "",
  });

  const selectedCount = allFilteredSelected
    ? Math.max(totalItems - deselectedIds.size, 0)
    : selectedIds.size;

  const isSelected = (id: string) =>
    allFilteredSelected ? !deselectedIds.has(id) : selectedIds.has(id);

  const clearSelection = () => {
    setSelectedIds(new Set());
    setAllFilteredSelected(false);
    setDeselectedIds(new Set());
  };

  const toggleSelection = (id: string) => {
    if (allFilteredSelected) {
      setDeselectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
        return next;
      });
      return;
    }

    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const buildFilterPayload = () => webListQuery(filters);

  // Only the latest request may update the list.
  const requestRef = useRef(0);
  const fetchTransactions = async (page: number, currentFilters: TxFilters) => {
    const request = ++requestRef.current;
    setLoading(true);
    setError(null);

    try {
      const offset = (page - 1) * itemsPerPage;
      const data = await getTransactions({
        ...webListQuery(currentFilters),
        includeSummary: true,
        limit: itemsPerPage,
        offset,
      });
      if (request !== requestRef.current) return;

      setTransactions(data.transactions || []);
      setSummary(data.summary ?? null);
      // Reviewing (or putting back) changes what waits in To review.
      getReviewQueue({ limit: 1 })
        .then((queue) => setWaitingForReview(queue.total))
        .catch(() => {});
      setTotalItems(data.total || 0);
    } catch (err) {
      if (request !== requestRef.current) return;
      console.error("Error fetching transactions:", err);
      setError(
        err instanceof Error ? err.message : "Failed to load transactions",
      );
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  };

  /** The URL follows the list, without a reload or a new history entry. */
  const syncUrl = (next: TxFilters, page: number, entry: string | null) => {
    const href = transactionsHref(next, { page, entry });
    if (`${window.location.pathname}${window.location.search}` !== href) {
      window.history.replaceState(window.history.state, "", href);
    }
  };

  // A change to the filters loads page 1, after a short pause so typing
  // in the search or amount boxes doesn't send a request per key.
  const filterKey = txFilterSearch(filters);
  const loadedKey = useRef(filterKey);
  useEffect(() => {
    if (filterKey === loadedKey.current) return;
    const timer = window.setTimeout(() => {
      loadedKey.current = filterKey;
      syncUrl(filters, 1, null);
      void fetchTransactions(1, filters);
    }, 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey]);

  const changeFilters = useCallback((patch: Partial<TxFilters>) => {
    setFilters((current) => ({ ...current, ...patch }));
    setCurrentPage(1);
    setFocusId(null);
    setNotice(null);
    clearSelection();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const clearFilters = useCallback(() => changeFilters(EMPTY_TX_FILTERS), [changeFilters]);

  // On arrival: the URL says what the list shows (the server may have
  // widened the review filter for `entry=`). A page restored from the
  // browser's cache can be older than its URL: the URL wins.
  useEffect(() => {
    const fromUrl = parseTxFilters(new URLSearchParams(window.location.search));
    const entry = new URLSearchParams(window.location.search).get("entry");
    if (!entry && txFilterSearch(fromUrl) !== txFilterSearch(initialFilters)) {
      setFilters(fromUrl);
      return;
    }
    syncUrl(initialFilters, initialPage, focusEntryId ? entry : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        bulkMenuRef.current &&
        !bulkMenuRef.current.contains(event.target as Node)
      ) {
        setShowBulkMenu(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const listRef = useRef<HTMLDivElement>(null);
  const handlePageChange = (page: number) => {
    setCurrentPage(page);
    setFocusId(null);
    syncUrl(filters, page, null);
    fetchTransactions(page, filters);
    listRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleEdit = (transaction: Transaction) => {
    setEditingTransaction(transaction);
    setEditModalOpen(true);
  };

  const handleSaveEdit = async (updatedTransaction: Transaction) => {
    try {
      await updateTransaction(updatedTransaction.id, {
        date: new Date(updatedTransaction.date).toISOString(),
        description: updatedTransaction.description,
        label: updatedTransaction.label,
        categoryId: updatedTransaction.category?.id || null,
        amountIn: updatedTransaction.amountIn ?? undefined,
        amountOut: updatedTransaction.amountOut ?? undefined,
        balance: updatedTransaction.balance ?? undefined,
        accountIdentifier: updatedTransaction.accountIdentifier ?? undefined,
        // undefined keeps the current linkage and links; null clears them.
        linkage: updatedTransaction.linkage,
      });

      // Refresh transactions
      await fetchTransactions(currentPage, filters);

      setModalState({
        isOpen: true,
        type: "success",
        title: "Success",
        message: "Transaction updated successfully",
      });
    } catch (error) {
      setModalState({
        isOpen: true,
        type: "error",
        title: "Error",
        message:
          error instanceof Error
            ? error.message
            : "Failed to update transaction",
      });
      throw error;
    }
  };

  const handleSplitTransaction = async (
    transactionId: string,
    children: Parameters<typeof splitTransaction>[1],
  ) => {
    try {
      await splitTransaction(transactionId, children);
      await fetchTransactions(currentPage, filters);

      setModalState({
        isOpen: true,
        type: "success",
        title: "Transaction split",
        message: "Transaction split successfully",
      });
    } catch (error) {
      setModalState({
        isOpen: true,
        type: "error",
        title: "Split failed",
        message:
          error instanceof Error
            ? error.message
            : "Failed to split transaction",
      });
      throw error;
    }
  };

  const handleAddCategory = async (name: string, color: string) => {
    try {
      const newCategory = await createCategory(name, color);
      setLocalCategories([...localCategories, newCategory]);
    } catch (error) {
      console.error("Failed to create category:", error);
      setModalState({
        isOpen: true,
        type: "error",
        title: "Error",
        message:
          error instanceof Error ? error.message : "Failed to create category",
      });
    }
  };

  const handleAddAccountIdentifier = () => {
    setModalState({
      isOpen: true,
      type: "info",
      title: "Add account",
      message: "Account creation feature coming soon!",
    });
  };

  const handleMarkReviewed = async (id: string) => {
    try {
      await setTransactionsReviewStatus([id], "reviewed");
      await fetchTransactions(currentPage, filters);
    } catch (err) {
      setModalState({
        isOpen: true,
        type: "error",
        title: "Error",
        message: err instanceof Error ? err.message : "Failed to mark the transaction reviewed.",
      });
    }
  };

  const handleDelete = (id: string) => {
    setModalState({
      isOpen: true,
      type: "warning",
      title: "Delete transaction",
      message:
        "Are you sure you want to delete this transaction? This action cannot be undone.",
      onConfirm: async () => {
        try {
          await deleteTransaction(id);

          // Refresh transactions
          setTransactions(transactions.filter((t) => t.id !== id));
          setTotalItems(totalItems - 1);

          setModalState({
            isOpen: true,
            type: "success",
            title: "Success",
            message: "Transaction deleted successfully.",
          });
        } catch (err) {
          setModalState({
            isOpen: true,
            type: "error",
            title: "Error",
            message:
              err instanceof Error
                ? err.message
                : "Failed to delete transaction",
          });
        }
      },
    });
  };

  const handleBulkDelete = () => {
    if (selectedCount === 0) return;

    setModalState({
      isOpen: true,
      type: "warning",
      title: "Delete transactions",
      message: `Are you sure you want to delete ${selectedCount} transaction${
        selectedCount === 1 ? "" : "s"
      }? This action cannot be undone.`,
      onConfirm: async () => {
        try {
          setBulkLoading(true);
          if (allFilteredSelected) {
            await bulkDeleteTransactionsByFilter(
              buildFilterPayload(),
              Array.from(deselectedIds),
            );
          } else {
            await bulkDeleteTransactionsByIds(Array.from(selectedIds));
          }
          clearSelection();
          await fetchTransactions(currentPage, filters);
          setModalState({
            isOpen: true,
            type: "success",
            title: "Deleted",
            message: "Transactions deleted successfully.",
          });
        } catch (err) {
          setModalState({
            isOpen: true,
            type: "error",
            title: "Error",
            message:
              err instanceof Error
                ? err.message
                : "Failed to delete transactions",
          });
        } finally {
          setBulkLoading(false);
        }
      },
    });
  };

  const handleBulkCategoryUpdate = async () => {
    if (!bulkCategoryId || selectedCount === 0) return;

    try {
      setBulkLoading(true);
      const updates = { categoryId: bulkCategoryId };
      if (allFilteredSelected) {
        await bulkUpdateTransactionsByFilter(
          buildFilterPayload(),
          Array.from(deselectedIds),
          updates,
        );
      } else {
        await bulkUpdateTransactionsByIds(Array.from(selectedIds), updates);
      }
      await fetchTransactions(currentPage, filters);
      setBulkCategoryId("");
      clearSelection();
      setModalState({
        isOpen: true,
        type: "success",
        title: "Updated",
        message: "Categories updated successfully.",
      });
    } catch (err) {
      setModalState({
        isOpen: true,
        type: "error",
        title: "Error",
        message:
          err instanceof Error ? err.message : "Failed to update categories",
      });
    } finally {
      setBulkLoading(false);
    }
  };

  const handleBulkDateUpdate = async () => {
    if (!bulkDate || selectedCount === 0) return;

    try {
      setBulkLoading(true);
      const updates = { date: bulkDate };
      if (allFilteredSelected) {
        await bulkUpdateTransactionsByFilter(
          buildFilterPayload(),
          Array.from(deselectedIds),
          updates,
        );
      } else {
        await bulkUpdateTransactionsByIds(Array.from(selectedIds), updates);
      }
      await fetchTransactions(currentPage, filters);
      setBulkDate("");
      clearSelection();
      setModalState({
        isOpen: true,
        type: "success",
        title: "Updated",
        message: "Dates updated successfully.",
      });
    } catch (err) {
      setModalState({
        isOpen: true,
        type: "error",
        title: "Error",
        message: err instanceof Error ? err.message : "Failed to update dates",
      });
    } finally {
      setBulkLoading(false);
    }
  };

  const handleExportCsv = async () => {
    if (selectedCount === 0) return;

    try {
      setBulkLoading(true);
      const csv = allFilteredSelected
        ? await exportTransactionsCsv({
            filters: buildFilterPayload(),
            excludeIds: Array.from(deselectedIds),
          })
        : await exportTransactionsCsv({ ids: Array.from(selectedIds) });

      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `transactions-${new Date()
        .toISOString()
        .slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      setModalState({
        isOpen: true,
        type: "error",
        title: "Error",
        message:
          err instanceof Error ? err.message : "Failed to export transactions",
      });
    } finally {
      setBulkLoading(false);
    }
  };

  const filtersActive = txFiltersActive(filters);

  return (
    <div className="flex h-full min-h-0 flex-col gap-6 overflow-hidden">
      {/* Filters */}
      <div className="shrink-0 space-y-3">
        <TransactionFilters
          filters={filters}
          onChange={changeFilters}
          onClear={clearFilters}
          onOpenPanel={() => setPanelOpen(true)}
          panelOpen={panelOpen}
          lookups={{ accounts, categories: localCategories }}
          availableYears={availableYears}
          summary={summary}
          waitingForReview={waitingForReview}
        />
        {notice ? (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-stroke px-4 py-2.5 text-sm text-dark-5 dark:border-dark-3 dark:text-dark-6">
            <AlertCircle className="size-4 shrink-0 text-primary" aria-hidden />
            {notice.kind === "outside" ? (
              <>
                That entry isn&apos;t in this list.
                <Link href={transactionsHref({}, { entry: notice.id })} className="font-medium text-primary hover:underline">
                  Show it
                </Link>
              </>
            ) : (
              "That entry no longer exists."
            )}
          </p>
        ) : null}
      </div>

      <TransactionFilterPanel
        open={panelOpen}
        onClose={() => setPanelOpen(false)}
        filters={filters}
        onChange={changeFilters}
        onClear={clearFilters}
        accounts={accounts}
        categories={localCategories}
        availableYears={availableYears}
        total={totalItems}
        loading={loading}
      />

      {/* Content */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {loading && transactions.length === 0 ? (
          <div className="flex h-full items-center justify-center py-12">
            <Loader2 className="w-8 h-8 animate-spin text-primary" />
          </div>
        ) : error ? (
          <div className="bg-red-light-5 dark:bg-red/20 border border-red-light-3 dark:border-red-dark rounded-lg p-6 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-red dark:text-red-light-1 shrink-0 mt-0.5" />
          <div>
            <h3 className="font-semibold text-red-dark dark:text-red-light-2">
              Error loading transactions
            </h3>
            <p className="mt-1 text-sm text-red-dark dark:text-red-light-1">
              {error}
            </p>
          </div>
          </div>
        ) : transactions.length === 0 ? (
          <EmptyState
            icon={Receipt}
            title={filtersActive ? EMPTY.transactions.filtered : EMPTY.transactions.title}
            message={filtersActive ? undefined : EMPTY.transactions.message}
            action={filtersActive ? { label: "Clear all", onClick: clearFilters } : { label: EMPTY.staged.action, href: "/imports" }}
          />
        ) : (
          <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
          {/* Pagination (Top) */}
          <Pagination
            currentPage={currentPage}
            totalPages={totalPages}
            totalItems={totalItems}
            itemsPerPage={itemsPerPage}
            onPageChange={handlePageChange}
            compact
            leftContent={
              <div className="flex items-center gap-2">
                <Checkbox
                  checked={allFilteredSelected && deselectedIds.size === 0}
                  indeterminate={allFilteredSelected && deselectedIds.size > 0}
                  onChange={(checked) => {
                    if (checked) {
                      setAllFilteredSelected(true);
                      setDeselectedIds(new Set());
                      setSelectedIds(new Set());
                    } else {
                      clearSelection();
                    }
                  }}
                />
                <span className="text-sm font-medium text-dark dark:text-white">
                  Select all
                </span>
                <span className="text-xs text-dark-5 dark:text-dark-6">
                  {selectedCount} selected
                </span>
              </div>
            }
            rightContent={
              <div className="relative" ref={bulkMenuRef}>
                <div className="flex items-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={handleExportCsv}
                    disabled={selectedCount === 0 || bulkLoading}
                    className="border border-primary"
                    title="Export selected"
                  >
                    <Download className="w-4 h-4" />
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={handleBulkDelete}
                    disabled={selectedCount === 0 || bulkLoading}
                    title="Delete selected"
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowBulkMenu((prev) => !prev)}
                    className="border border-stroke dark:border-dark-3"
                  >
                    <MoreHorizontal className="w-4 h-4" />
                  </Button>
                </div>

                {showBulkMenu && (
                  <div className="absolute right-0 z-20 mt-2 w-72 rounded-lg border border-stroke dark:border-dark-3 bg-white dark:bg-dark-2 shadow-dropdown p-3">
                    <div className="text-xs font-semibold text-dark-5 dark:text-dark-6 mb-2">
                      Bulk actions
                    </div>

                    <div className="space-y-3">
                      <div className="space-y-2">
                        <Select
                          value={bulkCategoryId}
                          onChange={(value) => setBulkCategoryId(value)}
                          options={[
                            { value: "", label: "Set Category" },
                            ...categories.map((category) => ({
                              value: category.id,
                              label: category.name,
                            })),
                          ]}
                          className="w-full"
                          buttonClassName="w-full"
                        />
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={handleBulkCategoryUpdate}
                          disabled={
                            !bulkCategoryId ||
                            selectedCount === 0 ||
                            bulkLoading
                          }
                          className="w-full"
                        >
                          Apply category
                        </Button>
                      </div>

                      <div className="space-y-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setShowBulkMenu(false);
                            setBulkReimbursable(true);
                          }}
                          disabled={selectedCount === 0 || allFilteredSelected || bulkLoading}
                          title={allFilteredSelected ? "Tick the rows to mark; select all doesn't apply here" : undefined}
                          className="w-full"
                        >
                          Reimbursable…
                        </Button>
                      </div>

                      <div className="space-y-2">
                        <div className="w-full h-11 rounded-lg border border-stroke dark:border-dark-3 bg-white dark:bg-dark-3">
                          <DatePicker
                            value={bulkDate}
                            onChange={(value) => setBulkDate(value)}
                            className="h-full"
                          />
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={handleBulkDateUpdate}
                          disabled={
                            !bulkDate || selectedCount === 0 || bulkLoading
                          }
                          className="w-full"
                        >
                          Apply date
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            }
          />

            <div
              ref={listRef}
              className={`min-h-0 flex-1 overflow-y-auto pr-1 transition-opacity ${loading ? "opacity-60" : ""}`}
              aria-busy={loading}
            >
              <CalendarTransactionList
                focusId={focusId}
                transactions={transactions}
                accountColorMap={accountColorMap}
                accountNameMap={accountNameMap}
                selectedIds={
                  allFilteredSelected
                    ? new Set(
                        transactions
                          .filter((transaction) => !deselectedIds.has(transaction.id))
                          .map((transaction) => transaction.id),
                      )
                    : selectedIds
                }
                onToggleSelect={toggleSelection}
                onEdit={handleEdit}
                onDelete={handleDelete}
                onMarkReviewed={handleMarkReviewed}
                onSplitChanged={async (message) => {
                  await fetchTransactions(currentPage, filters);
                  setModalState({ isOpen: true, type: "success", title: "Split", message });
                }}
                linkedTransactionsById={Object.fromEntries(
                  transactions.map((tx) => [
                    tx.id,
                    tx.linkedTransactions || {
                      reimburses: [],
                      reimbursedBy: [],
                    },
                  ]),
                )}
              />
            </div>
          </div>
        )}
      </div>

      {bulkReimbursable && selectedIds.size > 0 && !allFilteredSelected ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setBulkReimbursable(false)}>
          <div
            className="w-full max-w-2xl rounded-lg bg-white p-5 shadow-dropdown dark:bg-dark-2"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 className="mb-1 text-base font-semibold text-dark dark:text-white">
              Reimbursable ({selectedIds.size} selected)
            </h3>
            <p className="mb-4 text-xs text-dark-5 dark:text-dark-6">
              They keep their categories. Money in, internal transfers and reimbursements are skipped.
            </p>
            <ReimbursableEditor
              count={selectedIds.size}
              onCancel={() => setBulkReimbursable(false)}
              onSave={async (input) => {
                const result = await setTransactionsReimbursable({ ids: Array.from(selectedIds), ...input });
                setBulkReimbursable(false);
                clearSelection();
                await fetchTransactions(currentPage, filters);
                setModalState({
                  isOpen: true,
                  type: "success",
                  title: "Marked reimbursable",
                  message: `${result.skipped.length ? `${result.skipped.length} skipped (${result.skipped[0].reason.toLowerCase()}). ` : ""}$${result.owed.toFixed(2)} owed.`,
                });
              }}
            />
            <div className="mt-3 flex justify-start">
              <button
                type="button"
                className="text-sm font-medium text-primary"
                onClick={async () => {
                  try {
                    await clearTransactionsReimbursable(Array.from(selectedIds));
                    setBulkReimbursable(false);
                    clearSelection();
                    await fetchTransactions(currentPage, filters);
                  } catch (err) {
                    setModalState({
                      isOpen: true,
                      type: "error",
                      title: "Error",
                      message: err instanceof Error ? err.message : "Failed to unmark",
                    });
                  }
                }}
              >
                Unmark the selected instead
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Edit Transaction Modal */}
      {editingTransaction && (
        <EditTransactionModal
          isOpen={editModalOpen}
          transaction={editingTransaction}
          categories={localCategories}
          accountIdentifiers={accountNumbers}
          onClose={() => {
            setEditModalOpen(false);
            setEditingTransaction(null);
          }}
          onSave={handleSaveEdit}
          onLinksChanged={async (warnings) => {
            await fetchTransactions(currentPage, filters);
            if (warnings.length)
              setModalState({
                isOpen: true,
                type: "warning",
                title: "Links saved",
                message: warnings.join("\n"),
              });
          }}
          onImageChanged={(imageId) =>
            setTransactions((prev) =>
              prev.map((tx) =>
                tx.id === editingTransaction.id ? { ...tx, imageId } : tx,
              ),
            )
          }
          onSplit={handleSplitTransaction}
          onAddCategory={() => setIsAddCategoryModalOpen(true)}
          onAddAccountIdentifier={handleAddAccountIdentifier}
        />
      )}

      {/* Add Category Modal */}
      <AddCategoryModal
        isOpen={isAddCategoryModalOpen}
        onClose={() => setIsAddCategoryModalOpen(false)}
        onAdd={handleAddCategory}
      />

      {/* Modal */}
      <Modal
        isOpen={modalState.isOpen}
        onClose={() => setModalState({ ...modalState, isOpen: false })}
        title={modalState.title}
        message={modalState.message}
        type={modalState.type}
        onConfirm={modalState.onConfirm}
      />
    </div>
  );
}
