import { TransactionsClient, type EntryNotice } from "../../../components/transactions/TransactionsClient";
import {
  getTransactionPosition,
  getTransactions,
  getTransactionYears,
} from "@/app/actions/transactions";
import { getCategories } from "@/app/actions/categories";
import { getAccountNumbers } from "@/app/actions/accountNumbers";
import { getAccounts } from "@/app/actions/accounts";
import { getReviewQueue } from "@/app/actions/review";
import { pageOfOffset, parseTxFilters, txFilterSearch, type TxFilters, type TxSummary } from "@/lib/transactionFilters";
import { TRANSACTIONS_PER_PAGE, webListQuery } from "@/lib/transactionList";

type SearchParams = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

/**
 * Where `entry=<id>` lands: the page holding it under the filters. An entry
 * waiting for review is outside the default (reviewed) list, so for that
 * visit the list shows every review status, which its chip says.
 */
async function placeEntry(entryId: string, filters: TxFilters) {
  try {
    let position = await getTransactionPosition(entryId, webListQuery(filters));
    let placed = filters;
    if (position && !position.matches && position.reviewStatus === "to_review" && filters.review === "reviewed") {
      placed = { ...filters, review: "all" };
      position = await getTransactionPosition(entryId, webListQuery(placed));
    }
    if (position?.matches && position.offset !== null) {
      return { filters: placed, page: pageOfOffset(position.offset, TRANSACTIONS_PER_PAGE), focus: entryId, notice: null };
    }
    return { filters, page: 1, focus: null, notice: (position ? "outside" : "missing") as EntryNotice };
  } catch (err) {
    console.error("Error placing the entry:", err);
    return { filters, page: 1, focus: null, notice: "missing" as EntryNotice };
  }
}

async function getPage(filters: TxFilters, page: number) {
  try {
    const data = await getTransactions({
      ...webListQuery(filters),
      includeSummary: true,
      limit: TRANSACTIONS_PER_PAGE,
      offset: (page - 1) * TRANSACTIONS_PER_PAGE,
    });
    const total = data.total || 0;
    return {
      transactions: data.transactions || [],
      total,
      summary: (data.summary ?? null) as TxSummary | null,
    };
  } catch (err) {
    console.error("Error fetching transactions:", err);
    return { transactions: [], total: 0, summary: null };
  }
}

export default async function TransactionsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const entryId = first(params.entry).trim();
  const requestedPage = Math.max(1, Math.floor(Number(first(params.page)) || 1));
  const placed = entryId
    ? await placeEntry(entryId, parseTxFilters(params))
    : { filters: parseTxFilters(params), page: requestedPage, focus: null, notice: null };

  const [categories, accountNumbers, accounts, initialData, availableYears, waitingForReview] = await Promise.all([
    getCategories({ scope: "main" }),
    getAccountNumbers(),
    getAccounts().catch(() => []),
    getPage(placed.filters, placed.page),
    getTransactionYears(),
    // The list is reviewed entries only; this says how many wait in To review.
    getReviewQueue({ limit: 1 })
      .then((queue) => queue.total)
      .catch(() => 0),
  ]);
  const totalPages = Math.max(1, Math.ceil(initialData.total / TRANSACTIONS_PER_PAGE));

  return (
    <TransactionsClient
      // A different URL (Back, Forward or a link) starts the list afresh.
      key={`${txFilterSearch(placed.filters, { page: placed.page })}#${entryId}`}
      initialFilters={placed.filters}
      initialPage={Math.min(placed.page, totalPages)}
      initialTransactions={initialData.transactions}
      initialTotal={initialData.total}
      initialSummary={initialData.summary}
      initialWaitingForReview={waitingForReview}
      focusEntryId={placed.focus}
      entryNotice={placed.notice ? { kind: placed.notice, id: entryId } : null}
      categories={categories}
      accountNumbers={accountNumbers}
      accounts={accounts}
      availableYears={availableYears}
    />
  );
}
