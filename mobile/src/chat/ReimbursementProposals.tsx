import React, { useState } from "react";
import { Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { RADIUS, Button, Card, Txt, useTheme } from "../ui";
import {
  CARD_ROWS,
  changeLineView,
  changeLinesLabel,
  formatMoney,
  markPeople,
  markRowView,
  skippedGroups,
  unusedRepaymentText,
  type MarkPreview,
  type RepaymentChangePreview,
} from "./api";

function Heading({ title, count }: { title: string; count?: number }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
      <Txt bold style={{ flex: 1 }}>
        {title}
      </Txt>
      {count !== undefined && <Txt muted size={13}>{count}</Txt>}
    </View>
  );
}

function Row({ title, date, amount, notes = [], first = false }: { title: string; date: string; amount?: string; notes?: string[]; first?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: 12, paddingVertical: 8, borderTopWidth: first ? 0 : 1, borderColor: colors.line }}>
      <View style={{ flex: 1, gap: 1 }}>
        <Txt bold size={14} numberOfLines={1}>
          {title}
        </Txt>
        <Txt muted size={12}>
          {date}
        </Txt>
        {notes.map((note) => (
          <Txt key={note} muted size={12}>
            {note}
          </Txt>
        ))}
      </View>
      {!!amount && (
        <Txt bold size={14}>
          {amount}
        </Txt>
      )}
    </View>
  );
}

function SkippedGroup({ group, first }: { group: ReturnType<typeof skippedGroups>[number]; first: boolean }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ borderTopWidth: first ? 0 : 1, borderColor: colors.line }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${group.reason}, ${group.rows.length}`}
        onPress={() => setOpen(!open)}
        style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 }}
      >
        <Ionicons name={open ? "chevron-down" : "chevron-forward"} size={16} color={colors.muted} />
        <Txt size={14} style={{ flex: 1 }}>
          {group.reason}
        </Txt>
        <Txt muted size={13}>
          {group.rows.length}
        </Txt>
      </Pressable>
      {open && group.rows.map((row) => <Row key={row.id} title={row.title} date={row.date} />)}
    </View>
  );
}

/** Expenses marked as owed, given to someone else or unmarked: who owes what, the rows, and what is left out. */
export function MarkReimbursableView({ preview }: { preview: MarkPreview }) {
  const { colors } = useTheme();
  const [all, setAll] = useState(false);
  const rows = preview.rows || [];
  const shown = all ? rows : rows.slice(0, CARD_ROWS);
  const skipped = skippedGroups(preview.skipped);
  return (
    <>
      <Card>
        <Heading title={preview.action === "unmark" ? "Unmarked" : "Owed to you"} />
        <View>
          {markPeople(preview, formatMoney).map((person, index) => (
            <Row key={person.key} first={index === 0} title={person.name} date={person.detail} amount={person.amount} />
          ))}
        </View>
        {!!preview.note && <Txt size={14}>Note: {preview.note}</Txt>}
      </Card>
      {(preview.unusedRepayments || []).map((repayment) => (
        <View
          key={`${repayment.id}:${repayment.name}`}
          style={{ flexDirection: "row", gap: 8, padding: 12, borderRadius: RADIUS.control, backgroundColor: colors.amberTint }}
        >
          <Ionicons name="alert-circle-outline" size={18} color={colors.amber} />
          <Txt size={13} style={{ flex: 1, color: colors.amber }}>
            {unusedRepaymentText(repayment, formatMoney)}
          </Txt>
        </View>
      ))}
      <Card>
        <Heading title="Expenses" count={rows.length} />
        <View>
          {shown.map((row, index) => {
            const view = markRowView(row, preview, formatMoney);
            return <Row key={view.id} first={index === 0} title={view.title} date={view.date} amount={view.amount} notes={view.notes} />;
          })}
        </View>
        {shown.length < rows.length && <Button title={`Show all ${rows.length}`} secondary compact onPress={() => setAll(true)} />}
      </Card>
      {skipped.length > 0 && (
        <Card>
          <Heading title="Skipped" count={preview.skipped.length} />
          <View>
            {skipped.map((group, index) => (
              <SkippedGroup key={group.reason} group={group} first={index === 0} />
            ))}
          </View>
        </Card>
      )}
    </>
  );
}

/** Changes to repayments: each with the money it is about, what it pays back and what else changes. */
export function RepaymentChangeView({ preview }: { preview: RepaymentChangePreview }) {
  return (
    <>
      {(preview.items || []).map((item, index) => {
        const subject = item.subject && changeLineView(item.subject, formatMoney);
        const label = changeLinesLabel(item);
        return (
          <Card key={index}>
            <Heading title={item.heading} />
            {subject && <Row first title={subject.title} date={subject.date} amount={`${item.subject?.direction === "in" ? "+" : ""}${subject.amount}`} />}
            {item.lines.length > 0 && (
              <View>
                {!!label && (
                  <Txt muted size={12}>
                    {label}
                  </Txt>
                )}
                {item.lines.map((line, i) => {
                  const view = changeLineView(line, formatMoney);
                  return <Row key={view.id} first={i === 0} title={view.title} date={view.date} amount={view.amount} />;
                })}
              </View>
            )}
            {item.notes.map((note) => (
              <Txt key={note} size={13}>
                {note}
              </Txt>
            ))}
          </Card>
        );
      })}
    </>
  );
}
