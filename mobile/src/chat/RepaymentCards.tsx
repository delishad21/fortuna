import React, { useState } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { RADIUS, Button, Choice, Txt, useTheme } from "../ui";
import { NeedsBadge } from "./ActionCard";
import {
  NEEDS_APPROVAL,
  ROW_STATUS,
  choiceKey,
  choiceOptions,
  confirmLabel,
  entryPaysBack,
  needsLook,
  paymentLine,
  recordedCount,
  recordedTitle,
  repaymentDate,
  repaymentMoney,
  timeLeft,
  type Proposal,
  type RepaymentChoice,
  type RepaymentsBlock,
  type RepaymentsPreview,
} from "./api";

/** Repayments recorded from a screenshot: each entry with what it pays back, and one Undo. */
export function RepaymentsRecorded({ block, busy, onUndo }: { block: RepaymentsBlock; busy: boolean; onUndo: () => void }) {
  const { colors } = useTheme();
  return (
    <View style={{ borderRadius: RADIUS.control, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card, padding: 12, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Txt bold size={14} muted={!!block.undone} style={{ flex: 1 }}>
          {recordedTitle(block)}
        </Txt>
        {block.undone ? (
          <Txt muted size={12}>Undone</Txt>
        ) : (
          <Button title="Undo" compact secondary icon="arrow-undo-outline" disabled={busy} label={`Undo: ${recordedTitle(block)}`} onPress={onUndo} />
        )}
      </View>
      {block.entries.map((entry) => (
        <View key={entry.transactionId} style={{ flexDirection: "row", alignItems: "center", gap: 10, opacity: block.undone ? 0.6 : 1 }}>
          <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: colors.greenTint, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="arrow-down" size={16} color={colors.green} />
          </View>
          <View style={{ flex: 1, gap: 1 }}>
            <Txt size={14} numberOfLines={1} style={block.undone ? { textDecorationLine: "line-through" } : undefined}>
              {entry.sender || entry.label} · {repaymentDate(entry.date)}
            </Txt>
            <Txt muted size={12} numberOfLines={2}>
              Pays back {entryPaysBack(entry)}
            </Txt>
          </View>
          <Txt mono size={14} style={{ color: colors.green }}>
            +{repaymentMoney(entry.amount)}
          </Txt>
        </View>
      ))}
      {!!block.skipped && <Txt muted size={12}>{block.skipped} left out.</Txt>}
    </View>
  );
}

/**
 * The one confirmation for a screenshot with doubts: each payment as a card
 * with its match (changeable), the rows that need a look marked, and one
 * Record button for the whole batch.
 */
export function RepaymentsConfirm({ proposal, busy, onConfirm, onReject }: {
  proposal: Proposal;
  busy: boolean;
  onConfirm: (choices: RepaymentChoice[]) => void;
  onReject: () => void;
}) {
  const { colors } = useTheme();
  const preview = proposal.preview as RepaymentsPreview;
  const rows = preview.rows || [];
  const [choices, setChoices] = useState<RepaymentChoice[]>(() => rows.map((row) => row.choice));
  const left = timeLeft(proposal.expiresAt);
  return (
    <View style={{ borderRadius: RADIUS.control, borderWidth: 2, borderColor: colors.purple, backgroundColor: colors.tint, padding: 12, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <NeedsBadge label={NEEDS_APPROVAL} />
        {!!left && <Txt muted size={12}>{left}</Txt>}
      </View>
      <View style={{ gap: 2 }}>
        <Txt bold size={15}>{preview.title}</Txt>
        <Txt muted size={12}>{preview.detail}. Change any match, then record them all at once.</Txt>
      </View>
      {rows.map((row, index) => {
        const options = choiceOptions(row);
        const look = needsLook(row);
        return (
          <View key={row.index} style={{ borderRadius: RADIUS.control, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card, padding: 10, gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Txt bold size={14} style={{ flex: 1 }} numberOfLines={1}>{paymentLine(row)}</Txt>
              <View style={{ borderRadius: RADIUS.chip, paddingHorizontal: 6, paddingVertical: 2, backgroundColor: look ? colors.amberTint : colors.greenTint }}>
                <Txt bold size={11} style={{ color: look ? colors.amber : colors.green }}>{ROW_STATUS[row.status]}</Txt>
              </View>
            </View>
            {look && <Txt muted size={12}>{row.reason}</Txt>}
            <Choice
              label="Pays back"
              compact
              value={choiceKey(choices[index])}
              onChange={(key: string) => {
                const option = options.find((item) => item.key === key);
                if (option) setChoices((old) => old.map((choice, i) => (i === index ? option.choice : choice)));
              }}
              options={options.map((option) => ({ label: option.label, value: option.key, hint: option.detail }))}
            />
          </View>
        );
      })}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button title="Reject" secondary compact disabled={busy} style={{ flex: 1 }} onPress={onReject} />
        <Button title={confirmLabel(choices)} compact disabled={busy || !recordedCount(choices)} style={{ flex: 2 }} onPress={() => onConfirm(choices)} />
      </View>
    </View>
  );
}
