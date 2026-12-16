/**
 * The Transactions screen's list in the Calendar style: each day a date block
 * on the left (day, weekday, month, the day's total) beside a card of its rows;
 * every row has a stripe in its category's colour, the merchant logo (or the
 * solid category tile) in a circle, and the account as a small solid chip in
 * its colour under the amount. Only the Transactions screen uses it; every
 * other list keeps TransactionRow.
 */
import React from "react";
import { Pressable, View } from "react-native";
import { REVIEW, STATEMENT } from "../../frontend/shared/glossary";
import { formatOriginal } from "../../frontend/shared/foreignAmounts";
import {
  accountChipFill,
  accountChipText,
  dayNet,
  dayParts,
  dayTotalText,
  plainMoney,
  rowStripe,
} from "../../frontend/shared/calendarDays";
import { Checkbox, Group, RADIUS, statementNote, Txt, useTheme } from "./ui";
import { TransactionThumb } from "./images";

type Tone = "amber" | "red" | "neutral";

/** A day: its date block, then its rows in one card. */
export function CalendarDay({ dayKey, rows, children }: { dayKey: string; rows: any[]; children: React.ReactNode }) {
  const p = dayParts(dayKey);
  const total = dayNet(rows);
  return (
    <View style={{ flexDirection: "row", gap: 8, marginTop: 14 }}>
      <View
        accessible
        accessibilityLabel={`${p.weekday} ${p.day} ${p.month}${p.year ? ` ${p.year}` : ""}${total ? `, ${dayTotalText(total)}` : ""}`}
        style={{ width: 50, alignItems: "center", paddingTop: 6 }}
      >
        <Txt style={{ fontFamily: "Montserrat_700Bold", fontSize: 24, lineHeight: 28 }}>{p.day}</Txt>
        <Txt caps muted>
          {p.weekday}
        </Txt>
        <Txt muted size={10} bold style={{ lineHeight: 13 }}>
          {p.month.toUpperCase()}
          {p.year ? ` ${String(p.year).slice(2)}` : ""}
        </Txt>
        {total && (
          <Txt muted size={10} style={{ fontVariant: ["tabular-nums"], marginTop: 5, textAlign: "center" }}>
            {dayTotalText(total)}
          </Txt>
        )}
      </View>
      <Group style={{ flex: 1 }}>{children}</Group>
    </View>
  );
}

/** One transaction in the Calendar style. */
export function CalendarRow({
  item,
  onPress,
  onLongPress,
  selected,
  selectable,
}: {
  /** A transaction, with accountLabel and accountColor filled in from its account or identifier. */
  item: any;
  onPress?: () => void;
  onLongPress?: () => void;
  selected?: boolean;
  selectable?: boolean;
}) {
  const { colors } = useTheme();
  const income = Number(item.amountIn || 0) > 0;
  const internal = item.linkage?.type === "internal";
  const amount = income ? item.amountIn : item.amountOut;
  const currency = item.currency || "SGD";
  const foreign = item.originalCurrency && item.originalAmount != null;
  const missingAmount = foreign && item.sgdAmountStatus === "missing";
  // What the shared row shows as pills, as short coloured notes after the category.
  const notes: { label: string; tone: Tone }[] = [];
  if (item.reviewStatus === "to_review") notes.push({ label: REVIEW.toReview, tone: "amber" });
  if (internal) notes.push({ label: "Internal", tone: "neutral" });
  if (item.linkage?.type === "reimbursement" && item.category?.name !== "Reimbursement") notes.push({ label: "Reimbursement", tone: "neutral" });
  if (item.linkage?.reimbursedByAllocations?.length) notes.push({ label: "Reimbursed", tone: "neutral" });
  if (item.metadata?.sourceDetached) notes.push({ label: "Bank row removed", tone: "red" });
  if (item.reimbursable) notes.push({ label: "Reimbursable", tone: "neutral" });
  if (item.reimbursementResolvedAt) notes.push({ label: "Resolved manually", tone: "neutral" });
  if (foreign && item.sgdAmountStatus === "estimated") notes.push({ label: "Estimated", tone: "amber" });
  const statement = statementNote(item);
  if (statement) notes.push({ label: statement === "waiting" ? STATEMENT.waiting : STATEMENT.missing, tone: statement === "missing" ? "amber" : "neutral" });
  const toneColor = (tone: Tone) => (tone === "amber" ? colors.amber : tone === "red" ? colors.red : colors.muted);
  const chip = accountChipText(item.accountLabel, item.card);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={item.label || item.description}
      accessibilityState={selectable || selected ? { selected: !!selected } : undefined}
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={!onPress && !onLongPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingVertical: 12,
        paddingLeft: 10,
        paddingRight: 12,
        borderLeftWidth: 4,
        borderLeftColor: rowStripe(item.category),
        backgroundColor: selected ? colors.tint : pressed ? colors.sunken : "transparent",
      })}
    >
      {(selectable || selected) && <Checkbox checked={!!selected} />}
      <TransactionThumb item={item} size={36} round />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt bold size={14} numberOfLines={1}>
          {item.label || item.description}
        </Txt>
        <Txt muted size={12} numberOfLines={1}>
          {item.category?.name || "Uncategorized"}
        </Txt>
        {notes.length > 0 && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 8 }}>
            {notes.slice(0, 3).map((note) => (
              <Txt key={note.label} size={11} numberOfLines={1} style={{ color: toneColor(note.tone) }}>
                {note.label}
              </Txt>
            ))}
          </View>
        )}
      </View>
      <View style={{ alignItems: "flex-end", gap: 4, maxWidth: "45%" }}>
        <Txt figure size={16} style={{ color: internal ? colors.muted : income ? colors.green : colors.text }}>
          {missingAmount ? "SGD ?" : `${income ? "+" : internal ? "" : "−"}${plainMoney(Number(amount || 0), currency)}`}
        </Txt>
        {foreign && (
          <Txt muted size={11}>
            {formatOriginal(item.originalCurrency, item.originalAmount)}
          </Txt>
        )}
        {!!chip && (
          <View style={{ backgroundColor: accountChipFill(item.accountColor), borderRadius: RADIUS.chip, paddingHorizontal: 5, paddingVertical: 1 }}>
            <Txt bold size={10} numberOfLines={1} style={{ color: "#FFFFFF", lineHeight: 14 }}>
              {chip}
            </Txt>
          </View>
        )}
      </View>
    </Pressable>
  );
}
