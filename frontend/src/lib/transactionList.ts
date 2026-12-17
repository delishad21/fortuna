import { txListQuery, type TxFilters } from "./transactionFilters";

/** Rows per page on the web's Transactions list. */
export const TRANSACTIONS_PER_PAGE = 20;

/**
 * The getTransactions action's filters for the web: the period's days as the
 * start of the first and the end of the last (transaction dates are calendar
 * days stored as midnight UTC).
 */
export function webListQuery(filters: TxFilters) {
  const { from, to, ...rest } = txListQuery(filters);
  return {
    ...rest,
    dateFrom: from ? new Date(`${from}T00:00:00.000Z`) : undefined,
    dateTo: to ? new Date(`${to}T23:59:59.999Z`) : undefined,
  };
}
