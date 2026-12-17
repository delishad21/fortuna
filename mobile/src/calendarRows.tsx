/**
 * The Transactions screen's list in the Calendar style: each day a date block
 * on the left (day, weekday, month, the day's total in red when money went
 * out) beside a card of its rows; every row has a stripe in its category's
 * colour, the merchant logo (or the
 * solid category tile) in a circle, the bank's text under the name when the
 * name replaced it, the category as a dot and its name in its colour, and the
 * account as a small solid chip in its colour under the amount. The Transactions screen uses it, and
 * Analytics' Big Spendings uses its rows (CalendarRow); every other list keeps TransactionRow.
 */
import React from "react";
import { Pressable, View } from "react-native";
import { REVIEW, STATEMENT } from "../../frontend/shared/glossary";
import { entryTitle } from "../../frontend/shared/reimbursables";
import { formatOriginal } from "../../frontend/shared/foreignAmounts";
import {
  accountChipFill,
  accountChipText,
  categoryInk,
  dayNet,
  dayParts,
  dayTone,
  dayTotalText,
  plainMoney,
  rowDescription,
  rowStripe,
} from "../../frontend/shared/calendarDays";
import { Checkbox, fmtDate, Group, RADIUS, statementNote, today, Txt, useTheme } from "./ui";
import { TransactionThumb } from "./images";

type Tone = "amber" | "red" | "neutral";

/** A day: its date block, then its rows in one card. */
export function CalendarDay({ dayKey, rows, children }: { dayKey: string; rows: any[]; children: React.ReactNode }) {
  const { colors } = useTheme();
  const p = dayParts(dayKey, Number(today().slice(0, 4)));
  const total = dayNet(rows);
  const tone = dayTone(total);
  return (
    <View style={{ flexDirection: "row", gap: 8, marginTop: 14 }}>
      <View
        accessible
        accessibilityLabel={`${p.weekday} ${p.day} ${p.month}${p.year ? ` ${p.year}` : ""}${total ? `, ${dayTotalText(total)}` : ""}`}
        style={{ width: 50, alignItems: "center", paddingTop: 6 }}
      >
        <Txt style={{ fontFamily: "Montserrat_700Bold", fontSize: 24, lineHeight: 28}}>{p.day}</Txt>
        <Txt caps muted>
          {p.weekday}
        </Txt>
        <Txt muted size={10} bold style={{ lineHeight: 13 }}>
          {p.month.toUpperCase()}
          {p.year ? ` ${String(p.year).slice(2)}` : ""}
        </Txt>
        {total && (
          <Txt
            bold
            size={10}
            style={{
              fontVariant: ["tabular-nums"],
              marginTop: 5,
              textAlign: "center",
              color: tone === "spent" ? colors.red : tone === "earned" ? colors.green : colors.muted,
            }}
          >
            {dayTotalText(total)}
          </Txt>
        )}
      </View>
      <Group style={{ flex: 1 }}>{children}</Group>
    </View>
  );
}

/** One transaction in the Calendar style; outside a day's card it can show its date and extra tags. */
export function CalendarRow({
  item,
  onPress,
  onLongPress,
  selected,
  selectable,
  showDate = false,
  extra,
  highlight = false,
}: {
  /** A transaction, with accountLabel and accountColor filled in from its account or identifier. */
  item: any;
  onPress?: () => void;
  onLongPress?: () => void;
  selected?: boolean;
  selectable?: boolean;
  /** The date before the bank's text, for rows not grouped by day. */
  showDate?: boolean;
  /** Small tags under the row's own notes. */
  extra?: React.ReactNode;
  /** The row a link opened: tinted so it's easy to find again. */
  highlight?: boolean;
}) {
  const { colors, isDark } = useTheme();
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
  // Who owes it, when someone is named; else just that it is owed back.
  if (item.reimbursable) notes.push({ label: item.reimbursableOwedBy ? `Owed by ${item.reimbursableOwedBy}` : "Reimbursable", tone: "neutral" });
  if (item.reimbursementResolvedAt) notes.push({ label: "Resolved manually", tone: "neutral" });
  if (foreign && item.sgdAmountStatus === "estimated") notes.push({ label: "Estimated", tone: "amber" });
  // Only a real mismatch: "Waiting for statement" is left out here.
  if (statementNote(item) === "missing") notes.push({ label: STATEMENT.missing, tone: "amber" });
  const toneColor = (tone: Tone) => (tone === "amber" ? colors.amber : tone === "red" ? colors.red : colors.muted);
  const chip = accountChipText(item.accountLabel, item.card);
  const description = [showDate ? fmtDate(item.date, false) : null, rowDescription(item)].filter(Boolean).join(" · ");
  const ink = categoryInk(item.category, isDark);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={entryTitle(item)}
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
        borderLeftWidth: 5,
        borderLeftColor: rowStripe(item.category),
        backgroundColor: selected || highlight ? colors.tint : pressed ? colors.sunken : "transparent",
      })}
    >
      {(selectable || selected) && <Checkbox checked={!!selected} />}
      <TransactionThumb item={item} size={36} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt bold size={14} numberOfLines={1}>
          {entryTitle(item)}
        </Txt>
        {!!description && (
          <Txt muted size={12} numberOfLines={1}>
            {description}
          </Txt>
        )}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5, marginTop: 1 }}>
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: ink }} />
          <Txt bold size={12} numberOfLines={1} style={{ color: ink, flexShrink: 1 }}>
            {item.category?.name || "Uncategorized"}
          </Txt>
        </View>
        {notes.length > 0 && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 8 }}>
            {notes.slice(0, 3).map((note) => (
              <Txt key={note.label} size={11} numberOfLines={1} style={{ color: toneColor(note.tone) }}>
                {note.label}
              </Txt>
            ))}
          </View>
        )}
        {!!extra && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 2 }}>{extra}</View>}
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
