import type { TransactionTableProps } from "./types";

export function areTransactionTablePropsEqual(
  previous: TransactionTableProps,
  next: TransactionTableProps,
) {
  return (
    previous.transactions === next.transactions &&
    previous.categories === next.categories &&
    previous.accountIdentifier === next.accountIdentifier &&
    previous.accountColor === next.accountColor &&
    previous.accountIdentifiers === next.accountIdentifiers &&
    previous.isNewAccount === next.isNewAccount &&
    previous.duplicates === next.duplicates &&
    previous.selectedIndices === next.selectedIndices &&
    previous.nonDuplicateIndices === next.nonDuplicateIndices &&
    previous.isCheckingDuplicates === next.isCheckingDuplicates &&
    previous.isImporting === next.isImporting &&
    previous.showDuplicatesOnly === next.showDuplicatesOnly &&
    previous.showAccountSelector === next.showAccountSelector &&
    previous.showSelection === next.showSelection &&
    previous.pendingAccountColors === next.pendingAccountColors &&
    previous.onTransactionAccountIdentifierChange ===
      next.onTransactionAccountIdentifierChange &&
    previous.amountInHeader === next.amountInHeader &&
    previous.amountOutHeader === next.amountOutHeader &&
    previous.deferCellCommit === next.deferCellCommit &&
    previous.lockLinkedReimbursements === next.lockLinkedReimbursements &&
    previous.allowReservedCategorySelection ===
      next.allowReservedCategorySelection &&
    previous.clearLinkageOnCategoryChange ===
      next.clearLinkageOnCategoryChange &&
    previous.renderExpandedActions === next.renderExpandedActions &&
    previous.renderTypeActions === next.renderTypeActions &&
    previous.renderExpandedSlots === next.renderExpandedSlots &&
    previous.reviewActionLeft === next.reviewActionLeft &&
    previous.layout === next.layout &&
    previous.search === next.search &&
    previous.parsedData.success === next.parsedData.success &&
    previous.parsedData.filename === next.parsedData.filename &&
    previous.parsedData.parserId === next.parsedData.parserId &&
    previous.parsedData.count === next.parsedData.count &&
    previous.parsedData.transactions === next.parsedData.transactions
  );
}
