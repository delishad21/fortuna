import React, { useState } from "react";
import { Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Card, KeyValue, RADIUS, Section, Segmented, styles, Txt, fmtDate, money, plural, useTheme } from "./ui";
import { ENTRY_DETAILS } from "../../frontend/shared/glossary";
import { entryKindOptions, type ClassificationSummary, type EntryKind } from "../../frontend/shared/entryDetails";
import type { ReviewPrecedent } from "../../frontend/shared/reviewTypes";

/**
 * An open entry on the phone, in the order every screen of both apps has
 * (the web's EntryDetails): Needs attention, Details as a stacked list, Type
 * as a segmented control, How it was classified, the statement's data folded
 * away, then the screen's actions. Full-width sections, large tap targets.
 */

export interface AttentionRow {
  key: string;
  /** One plain line saying what needs doing. */
  text?: string;
  /** Its action, under the line (a full-width button). */
  action?: React.ReactNode;
  /** Or a whole control (a repayment to confirm, a question to answer). */
  body?: React.ReactNode;
}

/** One card listing what needs doing, each with its action. Nothing when nothing does. */
export function AttentionCard({ items }: { items: AttentionRow[] }) {
  const { colors } = useTheme();
  if (!items.length) return null;
  return (
    <View
      accessibilityLabel={ENTRY_DETAILS.attention}
      style={{ borderWidth: 1, borderColor: colors.purple, borderRadius: RADIUS.card, backgroundColor: colors.card, padding: 12, gap: 12 }}
    >
      <Txt bold size={14}>
        {ENTRY_DETAILS.attention}
      </Txt>
      {items.map((item) => (
        <View key={item.key} style={{ gap: 8 }}>
          {!!item.text && <Txt size={14}>{item.text}</Txt>}
          {item.action}
          {item.body}
        </View>
      ))}
    </View>
  );
}

export interface DetailRow {
  key: string;
  label: string;
  value: React.ReactNode;
  mono?: boolean;
}

/** Inside a card already (a review entry's card): the section's rows without a card of their own. */
const Box = ({ flat, style, children }: { flat?: boolean; style?: any; children: React.ReactNode }) =>
  flat ? <View style={style}>{children}</View> : <Card style={style}>{children}</Card>;

/** Details as a stacked list of label and value. */
export function DetailsSection({ rows, children, flat }: { rows: DetailRow[]; children?: React.ReactNode; flat?: boolean }) {
  if (!rows.length && !children) return null;
  return (
    <Section title={ENTRY_DETAILS.details}>
      <Box flat={flat} style={{ gap: 12 }}>
        {rows.map((row) => (
          <KeyValue key={row.key} label={row.label} value={row.value} mono={row.mono} />
        ))}
        {children}
      </Box>
    </Section>
  );
}

/**
 * The type as one segmented control (Expense or Income / Internal /
 * Reimbursement), its links under it as full-width buttons. Without
 * onChange it says the type in words.
 */
export function TypeSection({
  kind,
  income,
  onChange,
  note,
  children,
  flat,
}: {
  flat?: boolean;
  kind: EntryKind;
  income: boolean;
  onChange?: (kind: EntryKind) => void;
  note?: string | null;
  /** Under it: Reimbursable…, Reimbursed by…, what it pays back. */
  children?: React.ReactNode;
}) {
  const options = entryKindOptions(income);
  const labels = Object.fromEntries(options.map((option) => [option.value, option.label]));
  return (
    <Section title={ENTRY_DETAILS.type}>
      {onChange ? (
        <Segmented
          values={options.map((option) => option.value)}
          labels={labels}
          value={kind}
          onChange={(next) => next !== kind && onChange(next as EntryKind)}
        />
      ) : (
        <Box flat={flat}>
          <Txt bold>{labels[kind] ?? labels.none}</Txt>
        </Box>
      )}
      {!!note && (
        <Txt muted size={12} style={{ paddingHorizontal: 4 }}>
          {note}
        </Txt>
      )}
      {children}
    </Section>
  );
}

const precedentAmount = (p: ReviewPrecedent) =>
  p.amountIn ? `+${money(p.amountIn)}` : p.amountOut ? `-${money(p.amountOut)}` : money(0);

/** How it was classified: one sentence and its reason, the details, and what it was based on. */
export function ClassifiedSection({
  summary,
  precedents,
  extra,
  flat,
}: {
  flat?: boolean;
  summary: ClassificationSummary | null;
  precedents?: ReviewPrecedent[];
  /** More plain lines, e.g. a suggestion already decided. */
  extra?: string[];
}) {
  const lines = (extra ?? []).filter(Boolean);
  if (!summary && !precedents?.length && !lines.length) return null;
  return (
    <Section title={ENTRY_DETAILS.classified}>
      <Box flat={flat} style={{ gap: 8 }}>
        {!!summary && (
          <Txt size={14}>
            <Txt bold size={14}>
              {summary.sentence}
            </Txt>
            {summary.reason && !summary.changed ? ` — ${summary.reason}` : ""}
          </Txt>
        )}
        {/* Changed since: the reason was for the earlier choice, so it stands on its own line. */}
        {!!summary?.reason && summary.changed && <Txt size={14}>{summary.reason}</Txt>}
        {summary?.facts.map(([label, value]) => <KeyValue key={label} label={label} value={value} />)}
        {!!summary?.conflict && (
          <Txt muted size={13}>
            {summary.conflict}
          </Txt>
        )}
        {lines.map((line, i) => (
          <Txt key={i} muted size={13}>
            {line}
          </Txt>
        ))}
        {!!precedents?.length && (
          <View style={{ gap: 4 }}>
            <Txt muted size={13} bold>
              Based on {plural(precedents.length, "past entry", "past entries")}
            </Txt>
            {precedents.map((p) => (
              <View key={p.id} style={[styles.between, { gap: 8 }]}>
                <Txt size={13} numberOfLines={1} style={{ flex: 1 }}>
                  {fmtDate(p.date, false)} · {p.label || p.description}
                  {p.category ? ` · ${p.category}` : ""}
                </Txt>
                <Txt mono size={13} muted>
                  {precedentAmount(p)}
                </Txt>
              </View>
            ))}
          </View>
        )}
      </Box>
    </Section>
  );
}

/** The statement's own fields, folded until asked for. */
export function StatementDataSection({ rows }: { rows: Array<{ key: string; label: string; value: string }> }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  return (
    <View style={{ gap: 10 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={ENTRY_DETAILS.statementData}
        onPress={() => setOpen(!open)}
        hitSlop={8}
        style={[styles.row, { gap: 6, paddingHorizontal: 4, minHeight: 44 }]}
      >
        <Ionicons name={open ? "chevron-down" : "chevron-forward"} size={16} color={colors.muted} />
        <Txt bold size={14} muted>
          {ENTRY_DETAILS.statementData}
        </Txt>
      </Pressable>
      {open && (
        <Card style={{ gap: 10 }}>
          {rows.map((row) => (
            <KeyValue key={row.key} label={row.label} value={row.value} />
          ))}
        </Card>
      )}
    </View>
  );
}

/** The screen's actions, last: full-width buttons, stacked. */
export function ActionsSection({ children }: { children: React.ReactNode }) {
  const items = React.Children.toArray(children).filter(Boolean);
  if (!items.length) return null;
  return <View style={{ gap: 8 }}>{items}</View>;
}
