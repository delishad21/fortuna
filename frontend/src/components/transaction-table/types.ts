import type { MouseEvent, ReactNode } from "react";
import type { EntryDetailSlots } from "@/components/entries/EntryDetails";

export interface TransactionLinkage {
  type: "internal" | "reimbursement" | "reimbursed";
  reimbursesAllocations?: Array<{
    transactionId?: string;
    pendingBatchIndex?: number;
    stagedDraftId?: string;
    stagedRowId?: string;
    amount: number;
    amountBase?: number;
    reimbursingFxRate?: number;
    reimbursementBaseAmount?: number;
    targetDescription?: string;
    targetDate?: string;
    targetRemainingReimbursable?: number;
  }>;
  reimbursedByAllocations?: Array<{
    transactionId: string;
    amount: number;
    amountBase?: number;
  }>;
  leftoverAmount?: number;
  leftoverCategoryId?: string | null;
  reimbursementBaseAmount?: number;
  reimbursingFxRate?: number;
  syncToBankLedger?: boolean;
  autoDetected?: boolean; // True if parser detected
  detectionReason?: string; // Why it was detected
}

export interface Transaction {
  date: string;
  description: string;
  label?: string;
  categoryId?: string;
  amountIn?: number;
  amountOut?: number;
  balance?: number;
  accountIdentifier?: string;
  accountNumber?: string; // Account number extracted from statement (for import detection)
  entryTypeOverride?:
    | "spending"
    | "reimbursement"
    | "funding_out"
    | "funding_in";
  linkage?: TransactionLinkage | null;
  suggestedCategoryId?: string;
  suggestedLabel?: string;
  suggestedInternal?: boolean;
  suggestionSource?: "rule" | "history" | "heuristic";
  suggestionConfidence?: number;
  suggestionApplied?: boolean;
  /** Who owes it (Owed by): a saved row's description and label show them in place of another name in brackets. Display only. */
  owedBy?: string | null;
  metadata: Record<string, any>;
}

export interface Category {
  id: string;
  name: string;
  color: string;
}

export interface AccountIdentifier {
  id: string;
  accountIdentifier: string;
  color: string;
}

export interface ParseResult {
  success: boolean;
  filename: string;
  parserId: string;
  transactions: Transaction[];
  count: number;
}

export interface DuplicateMatch {
  transaction: {
    id: string;
    date: Date;
    description: string;
    amountIn: number | null;
    amountOut: number | null;
    category?: {
      name: string;
      color: string;
    };
  };
  matchScore: number;
  matchReasons: string[];
}

export interface TransactionTableProps {
  parsedData: ParseResult;
  transactions: Transaction[];
  categories: Category[];
  accountIdentifier: string;
  accountColor?: string;
  accountIdentifiers: AccountIdentifier[];
  isNewAccount?: boolean;
  duplicates?: Map<number, DuplicateMatch[]>;
  selectedIndices?: Set<number>;
  nonDuplicateIndices?: Set<number>;
  rowValidationErrors?: Map<number, string[]>;
  isCheckingDuplicates?: boolean;
  isImporting?: boolean;
  showDuplicatesOnly?: boolean;
  showAccountSelector?: boolean;
  showSelection?: boolean;
  pendingAccountColors?: Map<string, string>;
  onUpdateTransaction: (index: number, field: string, value: any) => void;
  onAccountIdentifierChange: (value: string) => void;
  onAccountColorChange?: (color: string) => void;
  onAddAccountIdentifier?: () => void;
  onTransactionAccountIdentifierChange?: (
    index: number,
    accountIdentifier: string,
  ) => void;
  onImport: () => void;
  onConfirmImport?: () => void;
  onSelectAll?: () => void;
  onDeselectAll?: () => void;
  onSelectVisible?: (indices: number[]) => void;
  onDeselectVisible?: (indices: number[]) => void;
  onToggleSelection?: (
    index: number,
    event?: MouseEvent<HTMLButtonElement>,
  ) => void;
  /** "New category" in a row's category picker; gets that row's index. */
  onAddCategoryClick: (index?: number) => void;
  onBack?: () => void;
  onLinkageChange?: (index: number, linkage: TransactionLinkage | null) => void;
  onOpenReimbursementSelector?: (index: number) => void;
  /** Money-out rows: choose the reimbursements that paid this expense back. */
  onOpenReimbursedBySelector?: (index: number) => void;
  onOpenSplitTransaction?: (index: number) => void;
  amountInHeader?: string;
  amountOutHeader?: string;
  deferCellCommit?: boolean;
  lockLinkedReimbursements?: boolean;
  allowReservedCategorySelection?: boolean;
  /**
   * An ordinary category on an internal or reimbursement row also calls
   * onLinkageChange(null) first (default). Off when onUpdateTransaction
   * clears the linkage itself, as one change.
   */
  clearLinkageOnCategoryChange?: boolean;
  renderExpandedActions?: (
    index: number,
    transaction: Transaction,
  ) => ReactNode;
  /** More buttons at the end of an open row's type line (Internal, Reimbursement, Reimbursed by…). */
  renderTypeActions?: (index: number, transaction: Transaction) => ReactNode;
  /** What the screen adds to an open row: what needs attention, more details, its actions (EntryDetails). */
  renderExpandedSlots?: (index: number, transaction: Transaction) => EntryDetailSlots | null | undefined;
  reviewActionLeft?: ReactNode;
  primaryActionLabel?: string;
  /** Shows the primary action as unavailable; the caller ignores clicks on it. */
  primaryActionDisabled?: boolean;
  /** Hide the toolbar when the surrounding page shows its actions. */
  showToolbar?: boolean;
  /** Small badges under a row's description (foreign amount, estimate, who owes it). */
  renderRowAccessory?: (index: number, transaction: Transaction) => ReactNode;
  /** Before a row's description: its category tile or merchant logo. */
  renderRowLeading?: (index: number, transaction: Transaction) => ReactNode;
  /**
   * "cards": the refreshed style (To review, the staged import): the table on
   * a card with depth, quiet column labels and tinted category pickers. Every
   * column and inline edit stays the same.
   * "sheet" (default): the plain spreadsheet (trip imports).
   */
  look?: "sheet" | "cards";
  /**
   * "review": To review's rows (EntryTable). Every cell centred in the row,
   * the icon against the name and its meta line (renderRowAccessory) as one
   * block, and the description taking the width the fixed-width Date, Label,
   * Category, In and Out columns leave.
   * "standard" (default): the import review's columns.
   */
  layout?: "standard" | "review";
  /**
   * The search, when the page has its own search box: the table filters its
   * rows by it and leaves its own search box out.
   */
  search?: string;
  /** Leave out the "Needs review" filter (the page has its own meaning of it). */
  hideNeedsReviewFilter?: boolean;
  /** Rows that start open (by index). */
  initiallyExpanded?: number[];
  /** Tint rows without a label or category as needing one (default on, as in an import). */
  highlightUnlabelled?: boolean;
}
