import React, { useState } from "react";
import { Alert, View } from "react-native";
import { useApi } from "./api";
import { Button, confirm, money, toast } from "./ui";
import { RepaymentProposalCard } from "./reimbursables";
import { owedSummary } from "../../frontend/shared/reimbursables";
import { Questions } from "./decision";
import { foreignAmountDetail, entryOfReview, type EntryTypeControls } from "./entry";
import { AttentionCard, ClassifiedSection, DetailsSection, TypeSection, type AttentionRow } from "./entryDetails";
import { ENTRY_TYPE, REVIEW, STATEMENT } from "../../frontend/shared/glossary";
import { entrySourceLabel } from "../../frontend/shared/entrySource";
import { entryLinkCount } from "../../frontend/shared/entryEdit";
import {
  classificationSummary,
  entryKind,
  paysBackText,
  reimbursedByText,
  reviewAttention,
} from "../../frontend/shared/entryDetails";
import { SPLIT, splitOriginOf, splitOriginText } from "../../frontend/shared/split";
import type { Account } from "../../frontend/shared/accountTypes";
import type { ReviewEntry } from "../../frontend/shared/reviewTypes";

/**
 * A To review entry's own content under its card, in the order every open
 * entry has: Needs attention (the repayment to confirm, its questions and
 * what else needs a decision) always shown; Details, Type and How it was
 * classified behind "Details"; then Mark reviewed.
 */
export function ReviewEntryDetails({
  item,
  account,
  controls,
  navigation,
  selecting,
  onReload,
  onMarkReviewed,
}: {
  item: ReviewEntry;
  /** Its account, when Fortuna knows it. */
  account?: Account;
  /** The card's type controls (EntryCard's children function). */
  controls: EntryTypeControls;
  navigation: any;
  /** Picking entries for a bulk change: only the card shows. */
  selecting?: boolean;
  onReload: () => Promise<any>;
  onMarkReviewed: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { call } = useApi();
  if (selecting) return null;
  const splitOrigin = splitOriginOf(item);
  const undoSplit = (parentId: string) =>
    confirm(SPLIT.undo, SPLIT.undoConfirm, async () => {
      if (!(await controls.saveLabel())) return;
      const result = await call("unsplitTransaction", parentId);
      toast(SPLIT.undone);
      if (result?.warnings?.length) Alert.alert(SPLIT.undo, result.warnings.join("\n"));
      await onReload();
    }, SPLIT.undo);
  const entry = entryOfReview(item);
  const toReview = item.reviewStatus === "to_review";
  const income = Number(item.amountIn || 0) > 0;
  const kind = entryKind(item.linkage);
  const links = entryLinkCount(entry.linkage);
  const attention: AttentionRow[] = [
    ...(item.reimbursementProposal
      ? [
          {
            key: "repayment",
            body: (
              <RepaymentProposalCard bare proposal={item.reimbursementProposal} title={controls.label() || item.description} navigation={navigation}
                before={controls.saveLabel} onConfirmed={onReload} />
            ),
          },
        ]
      : []),
    ...(item.questions?.length
      ? [{ key: "questions", body: <Questions transactionId={item.id} questions={item.questions} before={controls.saveLabel} onAnswered={onReload} /> }]
      : []),
    ...(toReview ? reviewAttention(item.reviewReasons, item.questions) : []).map((reason) => ({ key: reason.reason, text: reason.text })),
  ];
  const foreign = foreignAmountDetail(entry);
  const accountText = [account?.name || item.account || "No account", item.card?.last4 ? `Card ·· ${item.card.last4}` : null]
    .filter(Boolean)
    .join(" · ");
  const summary = classificationSummary({
    classification: item.classification,
    decision: item.decision,
    transactionType: item.transactionType,
    merchant: item.merchant,
    metadata: { userEdits: item.userEdits ?? null },
    category: item.category ? item.category.name : null,
  });
  return (
    <View style={{ gap: 12 }}>
      <AttentionCard items={attention} />
      {open && (
        <>
          <DetailsSection
            flat
            rows={[
              { key: "account", label: "Account", value: accountText },
              {
                key: "source",
                label: "Source",
                value: `${entrySourceLabel(item.entrySource)}${item.reconciled ? ` · ${STATEMENT.reconciled}` : ""}`,
              },
              ...(foreign ? [{ key: "foreign", label: "Charged", value: foreign }] : []),
              ...(item.time ? [{ key: "time", label: "Time", value: item.time }] : []),
              ...(splitOrigin ? [{ key: "split", label: SPLIT.splitFrom, value: splitOriginText(splitOrigin) }] : []),
            ]}
          />
          <TypeSection flat kind={kind} income={income} onChange={controls.linkControls ? controls.setKind : undefined}>
            {controls.linkControls && kind === "reimbursement" && (
              <Button title={paysBackText(links)} secondary icon="link-outline" onPress={controls.pickExpenses} />
            )}
            {controls.linkControls && !income && kind === "none" && (
              <Button
                title={item.reimbursable ? owedSummary(item.reimbursable, money) : ENTRY_TYPE.reimbursable}
                secondary
                onPress={controls.editOwed}
              />
            )}
            {controls.linkControls && !income && kind === "none" && (
              <Button title={reimbursedByText(links)} secondary icon="link-outline" onPress={controls.pickReimbursedBy} />
            )}
          </TypeSection>
          <ClassifiedSection flat summary={summary} precedents={item.precedents} />
          {splitOrigin ? (
            <Button title={SPLIT.undo} secondary icon="arrow-undo-outline" onPress={() => undoSplit(splitOrigin.id)} />
          ) : (
            <Button
              title={SPLIT.action}
              secondary
              icon="cut-outline"
              onPress={() => {
                const label = controls.label();
                void controls.saveLabel().then((saved) => {
                  if (saved) navigation.navigate("Split", { item: { ...item, label }, target: { kind: "saved", id: item.id, markReviewed: toReview } });
                });
              }}
            />
          )}
        </>
      )}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Button
            title={open ? "Hide details" : "Details"}
            label={open ? "Hide details" : "Show details"}
            secondary
            icon={open ? "chevron-up" : "chevron-down"}
            onPress={() => setOpen(!open)}
          />
        </View>
        {toReview && (
          <View style={{ flex: 1 }}>
            <Button title={REVIEW.markReviewed} icon="checkmark" onPress={onMarkReviewed} />
          </View>
        )}
      </View>
    </View>
  );
}
