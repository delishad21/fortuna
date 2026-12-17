import { Scissors } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { AccountIdentifierSelect } from "@/components/ui/AccountIdentifierSelect";
import { formatCurrency } from "@/components/analytics/parts";
import {
  EntryDetailsLayout,
  EntryTypeControl,
  howClassified,
  type DetailCell,
  type EntryDetailSlots,
} from "@/components/entries/EntryDetails";
import {
  classificationSummary,
  entryKind,
  paysBackText,
  reimbursedByText,
  statementDataRows,
  type EntryKind,
} from "@/lib/entryDetails";
import { Transaction, TransactionLinkage } from "./types";

interface AccountIdentifier {
  id: string;
  accountIdentifier: string;
  color: string;
}

interface TransactionRowExpandedProps {
  transaction: Transaction;
  colSpan: number;
  linkage?: TransactionLinkage | null;
  showOptions?: boolean;
  disabled?: boolean;
  linkedCount?: number;
  reimbursedByCount?: number;
  accountIdentifiers?: AccountIdentifier[];
  isNewAccount?: boolean;
  /** The screen's own block, after the type (a trip import's funding and valuation). */
  renderExpandedActions?: () => ReactNode;
  /** More type buttons, beside the type control (e.g. Reimbursable…). */
  renderTypeActions?: () => ReactNode;
  /** What the screen adds to the open entry: what needs attention, more details, its actions. */
  slots?: EntryDetailSlots | null;
  /** Fields at the top of Details (the phone card's description, date and amount). */
  leadingDetails?: ReactNode;
  onAccountIdentifierChange?: (accountIdentifier: string) => void;
  onAddAccountIdentifier?: () => void;
  onLinkageChange?: (linkage: TransactionLinkage | null) => void;
  onSelectReimbursement?: () => void;
  onSelectReimbursedBy?: () => void;
  onSplitTransaction?: () => void;
}

export function TransactionRowExpanded({ colSpan, ...props }: TransactionRowExpandedProps) {
  return (
    <tr className="border-b border-stroke dark:border-dark-3 bg-gray-1 dark:bg-dark-3/30">
      <td colSpan={colSpan} className="py-4 px-3 sm:px-4">
        {/* On a phone the table scrolls sideways: keep the details in view and wrapped to the screen. */}
        <div className="sticky left-3 max-w-[calc(100vw-3.5rem)] text-sm sm:static sm:max-w-none sm:pl-8">
          <TransactionRowDetails {...props} />
        </div>
      </td>
    </tr>
  );
}

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);

/**
 * What an open row shows, as every open entry does (EntryDetails): what needs
 * attention, its details (the account to pick, the statement file, the
 * screen's own cells), its type, how it was classified, the statement's data,
 * and the screen's actions. The table's expanded row and the phone-width entry
 * cards both use it.
 */
export function TransactionRowDetails({
  transaction,
  linkage,
  showOptions = false,
  disabled = false,
  linkedCount = 0,
  reimbursedByCount = 0,
  accountIdentifiers = [],
  isNewAccount = false,
  renderExpandedActions,
  renderTypeActions,
  slots,
  leadingDetails,
  onAccountIdentifierChange,
  onAddAccountIdentifier,
  onLinkageChange,
  onSelectReimbursement,
  onSelectReimbursedBy,
  onSplitTransaction,
}: Omit<TransactionRowExpandedProps, "colSpan">) {
  const metadata = (transaction.metadata ?? {}) as Record<string, unknown>;
  const income = Number(transaction.amountIn ?? 0) > 0;
  const kind = entryKind(linkage);
  const canBeReimbursed = Number(transaction.amountOut ?? 0) > 0 && kind === "none";
  const sourceFile = text(metadata.sourceFilename);
  const time = text(metadata.time);
  // Rows the assistant added to a staged import because the parser missed them.
  const addedRow = metadata.addedRow as { reason?: unknown } | undefined;

  const changeKind = (next: EntryKind) => {
    if (next === "reimbursement") onSelectReimbursement?.();
    else if (next === "internal") onLinkageChange?.({ type: "internal", autoDetected: false });
    else onLinkageChange?.(null);
  };

  const accountCell: DetailCell | null = onAccountIdentifierChange
    ? {
        key: "account",
        label: "Account",
        value: (
          <div className="max-w-xs" title="Changes this entry only">
            <AccountIdentifierSelect
              value={transaction.accountIdentifier || ""}
              accountIdentifiers={accountIdentifiers}
              onChange={onAccountIdentifierChange}
              onAddClick={onAddAccountIdentifier || (() => {})}
              disabled={disabled}
              newAccountBadge={isNewAccount}
            />
          </div>
        ),
        note: slots?.accountNote,
      }
    : transaction.accountIdentifier
      ? { key: "account", label: "Account", value: transaction.accountIdentifier, note: slots?.accountNote }
      : null;
  const details = [
    accountCell,
    sourceFile ? { key: "file", label: "Statement", value: sourceFile } : null,
    time ? { key: "time", label: "Time", value: time } : null,
    ...(slots?.details ?? []),
  ].filter(Boolean) as DetailCell[];

  const typeActions = slots?.typeActions ?? renderTypeActions?.();
  const typeLinks = showOptions ? (
    <>
      {kind === "reimbursement" && onSelectReimbursement ? (
        <Button variant="secondary" size="sm" onClick={onSelectReimbursement} disabled={disabled}>
          {paysBackText(linkedCount)}
        </Button>
      ) : null}
      {canBeReimbursed && onSelectReimbursedBy ? (
        <Button variant="secondary" size="sm" onClick={onSelectReimbursedBy} disabled={disabled}>
          {reimbursedByText(reimbursedByCount)}
        </Button>
      ) : null}
    </>
  ) : null;
  const type =
    showOptions || typeActions || linkage ? (
      <EntryTypeControl
        kind={kind}
        income={income}
        onChange={showOptions && onLinkageChange ? changeKind : undefined}
        disabled={disabled}
        actions={
          typeLinks || typeActions ? (
            <>
              {typeLinks}
              {typeActions}
            </>
          ) : null
        }
        note={linkage?.autoDetected && linkage.detectionReason ? `Detected automatically: ${linkage.detectionReason}` : null}
        panel={slots?.typePanel}
      />
    ) : null;

  const classification =
    slots?.classification !== undefined ? (
      slots.classification
    ) : (
      howClassified({
        summary: classificationSummary({
          metadata,
          suggestion:
            transaction.suggestionApplied || transaction.suggestedCategoryId || transaction.suggestedLabel
              ? { source: transaction.suggestionSource, confidence: transaction.suggestionConfidence }
              : null,
        }),
        extra: [
          addedRow ? `Added to this import by the assistant${text(addedRow.reason) ? `: ${text(addedRow.reason)}` : ""}` : null,
          ...(slots?.classificationExtra ?? []),
        ].filter(Boolean),
        formatAmount: formatCurrency,
      })
    );

  const statementData = statementDataRows(metadata, {
    omit: ["sourceFilename", "time", "accountIdentifier", ...(slots?.omitStatementData ?? [])],
    omitValues: [transaction.accountIdentifier],
  });

  const extra = renderExpandedActions?.();
  const actions =
    onSplitTransaction || slots?.actions ? (
      <>
        {onSplitTransaction ? (
          <Button variant="secondary" size="sm" onClick={onSplitTransaction} disabled={disabled} leftIcon={<Scissors className="size-4" />}>
            Split transaction
          </Button>
        ) : null}
        {slots?.actions}
      </>
    ) : null;

  return (
    <EntryDetailsLayout
      attention={slots?.attention}
      details={details}
      detailsLead={leadingDetails}
      type={type}
      extra={extra}
      classification={classification}
      statementData={statementData}
      actions={actions}
    />
  );
}
