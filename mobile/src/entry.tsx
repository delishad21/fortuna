import React, { useEffect, useState } from "react";
import { TextInput, View } from "react-native";
import { useApi, useResource } from "./api";
import { Button, Checkbox, Choice, Form, Pill, Sheet, styles, toast, notice, confirm, Txt, fmtDate, money, moneyCode, useTheme } from "./ui";
import { accountDisplay } from "../../frontend/shared/accounts";
import { entryCategoryChange, entryPatch, entryShownCategoryId, withReservedCategories, type EntryLinkage } from "../../frontend/shared/entryEdit";
import { isAmountMissing, isEstimated, originalAmountText } from "../../frontend/shared/foreignAmounts";
import type { SgdAmountStatus } from "../../frontend/shared/foreignAmounts";

/**
 * A saved transaction in the same row the import review uses: the label and
 * category right on the card, "Details" for the rest (date, description,
 * amounts, account), and every change saved on the transaction as it is made.
 * Reimbursements and To review both show their items this way.
 */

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
  /** Internal, or a reimbursement paying back expenses: the category shows it. */
  linkage?: EntryLinkage;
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
});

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
  pendingEdits,
  tone,
  selecting,
  selected,
  onToggle,
  badges,
  children,
  reservedCategories,
  onPickExpenses,
}: {
  entry: EntryData;
  categories: any[];
  accounts: any[];
  onSaved: () => void | Promise<void>;
  pendingEdits?: React.MutableRefObject<Map<string, Promise<boolean>>>;
  /** The card's left edge: a question to answer, or a repayment to confirm. */
  tone?: "amber" | "purple" | "green";
  selecting?: boolean;
  selected?: boolean;
  onToggle?: () => void;
  /** Pills under the amount: who owes it, why it's here. */
  badges?: React.ReactNode;
  /** What this card asks or offers: questions, repayments, who owes it. */
  children?: React.ReactNode;
  /**
   * Internal and Reimbursement in the category picker, as in the staged
   * import review: Reimbursement marks money in and then asks for its
   * expenses; an ordinary category undoes either.
   */
  reservedCategories?: boolean;
  /** Choose the expenses a reimbursement pays back (the link picker). */
  onPickExpenses?: (entry: EntryData) => void;
}) {
  const { colors } = useTheme();
  const { call } = useApi();
  const saveEntry = useEntrySave(onSaved);
  // One save at a time per entry, in the order they were made.
  const queue = (id: string, task: () => Promise<boolean>) => {
    const previous = pendingEdits?.current.get(id);
    const run = (previous ?? Promise.resolve(true)).then(task);
    pendingEdits?.current.set(id, run);
    void run.then((ok) => { if (ok && pendingEdits?.current.get(id) === run) pendingEdits.current.delete(id); });
    return run;
  };
  const save = (current: EntryData, values: Record<string, any>) => queue(current.id, () => saveEntry(current, values));
  const send = (body: Record<string, unknown>) =>
    queue(entry.id, async () => {
      try {
        await call("updateTransaction", entry.id, body);
        await onSaved();
        return true;
      } catch (error) {
        notice(error);
        return false;
      }
    });
  const categoryList = reservedCategories
    ? withReservedCategories(categories)
    : categories.filter((c) => !["internal", "reimbursement"].includes(String(c.name).toLowerCase()));
  const pickCategory = (categoryId: string) => {
    if (!reservedCategories) return void save(entry, { categoryId: categoryId || null });
    const change = entryCategoryChange(entry, categoryId || null, categoryList);
    if ("error" in change) return notice(new Error(change.error));
    const go = async () => {
      if (change.edit && !(await send(change.edit.body))) return;
      if (change.pickExpenses) onPickExpenses?.({ ...entry, ...(change.edit?.local ?? {}) });
    };
    if (change.confirm) confirm("Remove reimbursement?", change.confirm, go, "Remove");
    else void go();
  };
  const [label, setLabel] = useState(entry.label || "");
  const [editing, setEditing] = useState(false);
  useEffect(() => setLabel(entry.label || ""), [entry.label]);
  const income = Number(entry.amountIn || 0) > 0;
  const original = originalAmountText(entry);
  const edge = selected ? colors.purple : tone ? colors[tone] : "transparent";
  const commitLabel = () => {
    if (label.trim() !== (entry.label || "")) void save(entry, { label: label.trim() || null });
  };
  return (
    <View
      style={{
        backgroundColor: colors.card,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: selected ? colors.purple : colors.line,
        borderLeftWidth: 4,
        borderLeftColor: edge,
        padding: 12,
        gap: 8,
      }}
    >
      <View style={[styles.row, { alignItems: "flex-start", gap: 10 }]}>
        {selecting && <Checkbox checked={!!selected} label={`Select ${entry.label || entry.description}`} onChange={onToggle} />}
        <View style={{ flex: 1, gap: 2 }}>
          <View style={[styles.between, { alignItems: "flex-start", gap: 8 }]}>
            <Txt bold numberOfLines={2} style={{ flex: 1 }}>
              {entry.description}
            </Txt>
            <Txt mono size={14} tone={isAmountMissing(entry) ? "amber" : income ? "green" : undefined}>
              {isAmountMissing(entry) ? "SGD ?" : `${income ? "+" : "-"}${moneyCode(entry.amountIn || entry.amountOut, entry.currency || "SGD")}`}
            </Txt>
          </View>
          <View style={[styles.row, { gap: 6, flexWrap: "wrap" }]}>
            <Txt muted size={12}>
              {fmtDate(entry.date)}
            </Txt>
            {!!original && (
              <Txt muted size={12}>
                · {original} charged
              </Txt>
            )}
            {isEstimated(entry) && <Pill tone="amber" label="Estimated" />}
          </View>
        </View>
      </View>
      {!!badges && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>{badges}</View>}
      <TextInput
        accessibilityLabel={`Label for ${entry.description}`}
        value={label}
        placeholder="Label"
        placeholderTextColor={colors.faint}
        onChangeText={setLabel}
        onBlur={commitLabel}
        onSubmitEditing={commitLabel}
        returnKeyType="done"
        style={{
          borderWidth: 1,
          borderColor: colors.line,
          borderRadius: 8,
          paddingHorizontal: 10,
          paddingVertical: 8,
          fontSize: 14,
          fontFamily: "DMSans_400Regular",
          color: colors.text,
          backgroundColor: colors.card,
        }}
      />
      <View style={[styles.row, { gap: 8 }]}>
        <View style={{ flex: 1 }}>
          <Choice
            compact
            label="Category"
            placeholder="Uncategorized"
            value={(reservedCategories ? entryShownCategoryId(entry, categoryList) : entry.categoryId) || ""}
            options={[{ label: "Uncategorized", value: "" }, ...categoryList.map((c: any) => ({ label: c.name, value: c.id, color: c.color }))]}
            onChange={pickCategory}
          />
        </View>
        <Button title="Edit" label={`Edit ${entry.label || entry.description}`} compact secondary icon="create-outline" onPress={() => setEditing(true)} />
      </View>
      {children}
      <EntryEditSheet visible={editing} entry={entry} accounts={accounts} onClose={() => setEditing(false)} onSaved={onSaved} />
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
}: {
  visible: boolean;
  entry: EntryData;
  accounts: any[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { call } = useApi();
  return (
    <Sheet visible={visible} onClose={onClose} title="Edit" subtitle={entry.label || entry.description}>
      <Form
        key={`${entry.id}:${entry.date}:${entry.amountIn}:${entry.amountOut}:${entry.accountIdentifier}`}
        submit="Save"
        initial={{
          date: entry.date.slice(0, 10),
          description: entry.description,
          amountIn: entry.amountIn || "",
          amountOut: entry.amountOut || "",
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

