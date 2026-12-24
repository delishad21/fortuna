import { ENTRY_TYPE } from "../../frontend/shared/glossary";
import { ReimbursableSheet } from "./reimbursables";
import { entryTitle, titleForOwedBy, type ReimbursableFlag } from "../../frontend/shared/reimbursables";
import React, { useState } from "react";
import { View } from "react-native";
import { useApi, useResource } from "./api";
import { TransactionThumb } from "./images";
import type { LabelDrafts } from "./labelDrafts";
import { LabelInput } from "./labelInput";
import { RADIUS, Button, cardDepth, Checkbox, Choice, Form, Pill, Section, Segmented, Sheet, styles, toast, notice, confirm, Txt, fmtDate, today, money, moneyCode, useTheme } from "./ui";
import { accountDisplay } from "../../frontend/shared/accounts";
import {
  entryCategoryChange,
  entryLinkageChange,
  entryLinkCount,
  entryPatch,
  entryShownCategoryId,
  withReservedCategories,
  type EntryCategoryChange,
  type EntryLinkage,
} from "../../frontend/shared/entryEdit";
import { isAmountMissing, isEstimated, originalAmountText } from "../../frontend/shared/foreignAmounts";
import type { SgdAmountStatus } from "../../frontend/shared/foreignAmounts";

/**
 * A saved transaction in the same row the import review uses: the label and
 * category right on the card, "Details" for the rest (date, description,
 * amounts, account), and every change saved on the transaction as it is made.
 * Reimbursements and To review both show their items this way.
 */

/** An entry's type, as the card changes it: Internal or Reimbursement (confirmed and saved), and its links. */
export interface EntryTypeControls {
  /** The card saves type changes (the review's linkControls); without it the type is shown, not changed. */
  linkControls: boolean;
  setKind: (kind: "none" | "internal" | "reimbursement") => void;
  /** Opens the Reimbursable sheet. */
  editOwed: () => void;
  pickExpenses: () => void;
  pickReimbursedBy: () => void;
  /** Saves the typed label and waits for the entry's other edits; false when something wasn't saved (shown already). */
  saveLabel: () => Promise<boolean>;
  /** The label as typed, saved or not. */
  label: () => string | null;
}

/** What the card shows and edits; build it with entryOfReview or entryOfItem. */
export interface EntryData {
  id: string;
  date: string;
  description: string;
  label: string | null;
  categoryId: string | null;
  amountIn: number | null;
  amountOut: number | null;
  /** The statement identifier of its account. */
  accountIdentifier: string | null;
  currency?: string;
  originalCurrency?: string | null;
  originalAmount?: number | null;
  sgdAmountStatus?: SgdAmountStatus;
  /** Internal, a reimbursement paying back expenses, or an expense paid back ("reimbursed"). */
  linkage?: EntryLinkage;
  reimbursable?: ReimbursableFlag | null;
  /** The merchant logo or receipt, when it has one. */
  imageId?: string | null;
}

export const entryOfReview = (e: any): EntryData => ({
  id: e.id,
  date: e.date,
  description: e.description,
  label: e.label ?? null,
  categoryId: e.category?.id ?? null,
  amountIn: e.amountIn ?? null,
  amountOut: e.amountOut ?? null,
  accountIdentifier: e.account ?? null,
  currency: e.currency,
  originalCurrency: e.originalCurrency,
  originalAmount: e.originalAmount,
  sgdAmountStatus: e.sgdAmountStatus,
  linkage: e.linkage ?? null,
  reimbursable: e.reimbursable,
  imageId: e.imageId ?? null,
});

export const entryOfItem = (i: any): EntryData => ({
  id: i.id,
  date: i.date,
  description: i.description,
  label: i.label ?? null,
  categoryId: i.category?.id ?? null,
  amountIn: null,
  amountOut: i.amountOut ?? null,
  accountIdentifier: i.accountIdentifier ?? null,
  currency: i.currency,
  originalCurrency: i.originalCurrency,
  originalAmount: i.originalAmount,
  sgdAmountStatus: i.sgdAmountStatus,
  imageId: i.imageId ?? null,
});

/** A foreign charge for a row's meta line, "JPY 5,980 · est. SGD", or null (the web's foreignAmountDetail). */
export function foreignAmountDetail(entry: Pick<EntryData, "originalCurrency" | "originalAmount" | "sgdAmountStatus">) {
  const original = originalAmountText(entry);
  if (!original) return null;
  return [original, isEstimated(entry) ? "est. SGD" : null, isAmountMissing(entry) ? "SGD amount needed" : null].filter(Boolean).join(" · ");
}

/** Saves what changed with the checks the import review has; resolves false when it was refused. */
export function useEntrySave(onSaved: () => void | Promise<void>) {
  const { call } = useApi();
  return async (entry: EntryData, values: Record<string, any>) => {
    const edit = entryPatch(entry, values);
    if ("error" in edit) {
      notice(new Error(edit.error));
      return false;
    }
    if (!Object.keys(edit.body).length) return true;
    try {
      await call("updateTransaction", entry.id, edit.body);
      await onSaved();
      return true;
    } catch (error) {
      notice(error);
      return false;
    }
  };
}

/** The list of categories and accounts the card's pickers use. */
export function useEntryChoices() {
  const categories = useResource<any[]>("getCategories", { scope: "main" });
  const accounts = useResource<any[]>("getAccountNumbers");
  return { categories: categories.data || [], accounts: accounts.data || [] };
}

export function EntryCard({
  entry,
  categories,
  accounts,
  onSaved,
  drafts,
  tone,
  accountColor,
  selecting,
  selected,
  onToggle,
  badges,
  children,
  linkControls,
  onPickExpenses,
  onPickReimbursedBy,
}: {
  entry: EntryData;
  categories: any[];
  accounts: any[];
  onSaved: () => void | Promise<void>;
  /** The screen's typed labels and the edits still being saved, which its own actions wait for. */
  drafts: LabelDrafts;
  /** The card's left edge when its account has no colour: a question to answer, or a repayment to confirm. */
  tone?: "amber" | "purple" | "green";
  /** The card's left edge: its account's colour, as on Transactions rows. Found in `accounts` when not given. */
  accountColor?: string;
  selecting?: boolean;
  selected?: boolean;
  onToggle?: () => void;
  /** The meta line under the name (what needs a decision, quiet details); by default the foreign charge. */
  badges?: React.ReactNode;
  /**
   * What this card asks or offers: questions, repayments, who owes it. As a
   * function it gets the card's type controls (EntryTypeControls) to show in
   * its open details; Edit then leaves the type out.
   */
  children?: React.ReactNode | ((controls: EntryTypeControls) => React.ReactNode);
  /**
   * The staged import review's linkage, saved as it is made: Internal and
   * Reimbursement in the category picker (Reimbursement marks money in and
   * then asks for its expenses; an ordinary category undoes either), and
   * Reconciliation in Edit (None / Internal / Reimbursement, Reimbursed by…).
   */
  linkControls?: boolean;
  /** Choose the expenses a reimbursement pays back (the link picker). */
  onPickExpenses?: (entry: EntryData) => void;
  /** Choose the money in that paid an expense back (the link picker). */
  onPickReimbursedBy?: (entry: EntryData) => void;
}) {
  const { colors, isDark } = useTheme();
  const { call } = useApi();
  const saveEntry = useEntrySave(onSaved);
  /** The entry with its label as typed, for what opens from the card. */
  const typed = (): EntryData => ({ ...entry, label: drafts.label(entry.id, entry.label) });
  /** A tap doesn't blur the label's box: every other action on the card saves it first. */
  const commitLabel = () => void drafts.commit(entry.id);
  const save = (current: EntryData, values: Record<string, any>) => drafts.queue(current.id, () => saveEntry(current, values));
  const send = (body: Record<string, unknown>) =>
    drafts.queue(entry.id, async () => {
      try {
        await call("updateTransaction", entry.id, body);
        await onSaved();
        return true;
      } catch (error) {
        notice(error);
        return false;
      }
    });
  const categoryList = linkControls
    ? withReservedCategories(categories)
    : categories.filter((c) => !["internal", "reimbursement"].includes(String(c.name).toLowerCase()));
  /** A category or linkage change: confirm, save, then pick the expenses of a reimbursement. */
  const runChange = (change: EntryCategoryChange) => {
    const current = typed();
    commitLabel();
    if ("error" in change) return notice(new Error(change.error));
    const go = async () => {
      if (change.edit && !(await send(change.edit.body))) return;
      if (change.pickExpenses) onPickExpenses?.({ ...current, ...(change.edit?.local ?? {}) });
    };
    if (change.confirm) confirm("Remove links?", change.confirm, go, "Remove");
    else void go();
  };
  const pickCategory = (categoryId: string) => {
    commitLabel();
    if (!linkControls) return void save(entry, { categoryId: categoryId || null });
    runChange(entryCategoryChange(entry, categoryId || null, categoryList));
  };
  const links = entryLinkCount(entry.linkage);
  const owedBy = entry.reimbursable?.owedBy;
  const [editing, setEditing] = useState(false);
  const [editingOwed, setEditingOwed] = useState(false);
  /** The type and its links, for the open details or Edit. */
  const typeControls: EntryTypeControls = {
    linkControls: !!linkControls,
    setKind: (kind) => runChange(entryLinkageChange(entry, kind === "none" ? null : { type: kind }, categoryList)),
    editOwed: () => {
      commitLabel();
      setEditingOwed(true);
    },
    pickExpenses: () => {
      commitLabel();
      onPickExpenses?.(typed());
    },
    pickReimbursedBy: () => {
      commitLabel();
      onPickReimbursedBy?.(typed());
    },
    saveLabel: () => drafts.flush([entry.id]),
    label: () => typed().label,
  };
  const income = Number(entry.amountIn || 0) > 0;
  // The meta line under the name: the caller's, or by default the foreign charge.
  const foreign = foreignAmountDetail(entry);
  const meta = badges !== undefined ? badges : foreign ? <Txt muted size={12}>{foreign}</Txt> : null;
  const edgeColor = accountColor || accounts.find((a: any) => a.accountIdentifier === entry.accountIdentifier)?.color;
  const edge = selected ? colors.purple : edgeColor || (tone ? colors[tone] : "transparent");
  // The tile: the category shown in the picker (Internal and Reimbursement included).
  const shownCategoryId = linkControls ? entryShownCategoryId(entry, categoryList) : entry.categoryId;
  const shownCategory = categoryList.find((c: any) => c.id === shownCategoryId) ?? null;
  return (
    <View
      style={{
        backgroundColor: colors.card,
        borderRadius: RADIUS.card,
        borderWidth: 1,
        ...cardDepth(colors, isDark),
        ...(selected ? { borderColor: colors.purple, borderTopColor: colors.purple } : {}),
        borderLeftWidth: 4,
        borderLeftColor: edge,
        padding: 12,
        gap: 8,
      }}
    >
      <View style={[styles.row, { alignItems: "flex-start", gap: 10 }]}>
        {selecting && <Checkbox checked={!!selected} label={`Select ${entryTitle({ label: entry.label, description: entry.description, owedBy })}`} onChange={onToggle} />}
        <TransactionThumb item={{ imageId: entry.imageId, category: shownCategory }} size={36} />
        <View style={{ flex: 1, gap: 2 }}>
          <View style={[styles.between, { alignItems: "flex-start", gap: 8 }]}>
            <Txt bold numberOfLines={2} style={{ flex: 1 }}>
              {titleForOwedBy(entry.description, owedBy)}
            </Txt>
            {/* Money out in the text colour, money in green, as on the web's review rows. */}
            <Txt figure size={15} tone={isAmountMissing(entry) ? "amber" : income ? "green" : undefined}>
              {isAmountMissing(entry) ? "SGD ?" : `${income ? "+" : "\u2212"}${moneyCode(entry.amountIn || entry.amountOut, entry.currency || "SGD")}`}
            </Txt>
          </View>
          <Txt muted size={12}>
            {fmtDate(entry.date, !String(entry.date).startsWith(today().slice(0, 4)))}
          </Txt>
        </View>
      </View>
      {(!!meta || (linkControls && links > 0)) && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          {meta}
          {linkControls && links > 0 && (
            <Pill icon="link-outline" label={entry.linkage?.type === "reimbursed" ? `Reimbursed by ${links}` : `${links} linked`} />
          )}
        </View>
      )}
      <LabelInput
        drafts={drafts}
        id={entry.id}
        label={entry.label}
        description={entry.description}
        // Another name in brackets shows who owes it until the label is edited (display only).
        display={titleForOwedBy(entry.label || "", owedBy)}
      />
      <View style={[styles.row, { gap: 8 }]}>
        <View style={{ flex: 1 }}>
          <Choice
            compact
            label="Category"
            placeholder="Uncategorized"
            value={shownCategoryId || ""}
            options={[{ label: "Uncategorized", value: "" }, ...categoryList.map((c: any) => ({ label: c.name, value: c.id, color: c.color, icon: c.icon ?? null }))]}
            onChange={pickCategory}
          />
        </View>
        <Button title="Edit" label={`Edit ${entryTitle({ label: entry.label, description: entry.description, owedBy })}`} compact secondary icon="create-outline"
          onPress={() => {
            commitLabel();
            setEditing(true);
          }}
        />
      </View>
      {typeof children === "function" ? children(typeControls) : children}
      {linkControls && <ReimbursableSheet visible={editingOwed} ids={[entry.id]} current={entry.reimbursable}
        amountOut={entry.amountOut ?? undefined} onClose={() => setEditingOwed(false)} onSaved={onSaved} />}
      <EntryEditSheet
        visible={editing}
        entry={typed()}
        accounts={accounts}
        onClose={() => setEditing(false)}
        onSaved={onSaved}
        reconciliation={
          linkControls && typeof children !== "function"
            ? {
                setKind: (kind) => {
                  setEditing(false);
                  typeControls.setKind(kind);
                },
                editOwed: () => {
                  setEditing(false);
                  typeControls.editOwed();
                },
                pickExpenses: () => {
                  setEditing(false);
                  typeControls.pickExpenses();
                },
                pickReimbursedBy: () => {
                  setEditing(false);
                  typeControls.pickReimbursedBy();
                },
              }
            : undefined
        }
      />
    </View>
  );
}

/** The rest of an entry: date, description, amounts and account, the import review's own fields and checks. */
export function EntryEditSheet({
  visible,
  entry,
  accounts,
  onClose,
  onSaved,
  reconciliation,
}: {
  visible: boolean;
  entry: EntryData;
  accounts: any[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  /** The staged review's Reconciliation section: internal or a reimbursement, and the links. */
  reconciliation?: {
    setKind: (kind: "none" | "internal" | "reimbursement") => void;
    editOwed: () => void;
    pickExpenses: () => void;
    pickReimbursedBy: () => void;
  };
}) {
  const { call } = useApi();
  const income = Number(entry.amountIn || 0) > 0;
  const kind = entry.linkage?.type === "internal" ? "internal" : entry.linkage?.type === "reimbursement" ? "reimbursement" : "none";
  const links = entryLinkCount(entry.linkage);
  return (
    <Sheet visible={visible} onClose={onClose} title="Edit" subtitle={entryTitle({ label: entry.label, description: entry.description, owedBy: entry.reimbursable?.owedBy })}>
      {!!reconciliation && (
        <Section title={ENTRY_TYPE.field}>
          <Segmented
            values={income ? ["none", "internal", "reimbursement"] : ["none", "internal"]}
            labels={{ none: ENTRY_TYPE.none, internal: ENTRY_TYPE.internal, reimbursement: ENTRY_TYPE.reimbursement }}
            value={kind}
            onChange={(next) => next !== kind && reconciliation.setKind(next as "none" | "internal" | "reimbursement")}
          />
          {kind === "reimbursement" && (
            <Button
              title={links ? `What does this pay back? (${links} linked)` : "What does this pay back?"}
              compact secondary icon="link-outline"
              onPress={reconciliation.pickExpenses}
            />
          )}
          {!income && kind === "none" && (
            <Button title={entry.reimbursable ? "Edit reimbursable" : "Reimbursable…"} compact secondary onPress={reconciliation.editOwed} />
          )}
          {!income && kind === "none" && (
            <Button
              title={links ? `Reimbursed by ${links}…` : "Reimbursed by…"}
              compact secondary icon="link-outline"
              onPress={reconciliation.pickReimbursedBy}
            />
          )}
        </Section>
      )}
      <Form
        key={`${entry.id}:${entry.date}:${entry.amountIn}:${entry.amountOut}:${entry.accountIdentifier}`}
        submit="Save"
        initial={{
          date: entry.date.slice(0, 10),
          description: entry.description,
          amountIn: entry.amountIn ? Number(entry.amountIn).toFixed(2) : "",
          amountOut: entry.amountOut ? Number(entry.amountOut).toFixed(2) : "",
          accountIdentifier: entry.accountIdentifier || "",
        }}
        fields={[
          { key: "date", label: "Date", type: "date", required: true },
          { key: "description", label: "Description", required: true },
          { key: "amountIn", label: "Money in", type: "number" },
          { key: "amountOut", label: entry.originalCurrency ? "Money out (SGD)" : "Money out", type: "number" },
          {
            key: "accountIdentifier",
            label: "Account",
            options: [
              { label: "No account", value: "" },
              ...accounts.map((a: any) => ({ label: accountDisplay(a), value: a.accountIdentifier, color: a.color })),
            ],
          },
        ]}
        onSave={async (values) => {
          const edit = entryPatch(entry, {
            date: values.date,
            description: values.description,
            accountIdentifier: values.accountIdentifier || null,
            amountIn: values.amountIn === "" ? null : values.amountIn,
            amountOut: values.amountOut === "" ? null : values.amountOut,
          });
          if ("error" in edit) throw new Error(edit.error);
          if (Object.keys(edit.body).length) await call("updateTransaction", entry.id, edit.body);
          toast("Saved");
          onClose();
          await onSaved();
        }}
      />
    </Sheet>
  );
}

