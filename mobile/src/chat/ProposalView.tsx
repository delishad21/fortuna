import React from "react";
import { View } from "react-native";
import { RADIUS, Card, Txt, TransactionRow, useTheme } from "../ui";
import { MARK_KIND, REPAYMENT_CHANGE_KIND, REPAYMENTS_KIND, ROW_STATUS, choiceKey, choiceOptions, paymentLine, type RepaymentsPreview } from "./api";
import {
  Proposal,
  CategoryChip,
  FieldDiff,
  PreviewReferences,
  categoryChip,
  fieldText,
  formatMoney,
  groupTransactionChanges,
  linkageView,
  ruleSummary,
  shortDate,
  signedAmount,
  summaryLabel,
  summaryValue,
  transactionTitle,
  FIELD_LABELS,
  LinkChange,
  linkChangeView,
  previewAccountName,
  accountDisplay,
} from "./api";

import { MarkReimbursableView, RepaymentChangeView } from "./ReimbursementProposals";

const NEUTRAL = "#9CA3AF";

function Dot({ color }: { color?: string | null }) {
  return (
    <View
      style={{
        width: 10,
        height: 10,
        borderRadius: 5,
        backgroundColor: color || NEUTRAL,
      }}
    />
  );
}
function Chip({ value }: { value: CategoryChip | null }) {
  if (!value) return <Txt muted>None</Txt>;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Dot color={value.color} />
      <Txt>{value.name}</Txt>
    </View>
  );
}
function Label({ children }: { children: React.ReactNode }) {
  return (
    <Txt
      muted
      size={11}
      style={{ textTransform: "uppercase", letterSpacing: 0.5 }}
    >
      {children}
    </Txt>
  );
}

function Linkage({
  value,
  references,
}: {
  value: any;
  references: PreviewReferences;
}) {
  const { colors } = useTheme();
  const view = linkageView(value, references);
  return (
    <View style={{ gap: 6 }}>
      <Txt>{view.label}</Txt>
      {view.links.length > 0 && (
        <Txt muted size={12}>
          {view.kind === "reimbursement" ? "Pays back" : "Paid back by"}
        </Txt>
      )}
      {view.links.map((link) => (
        <View
          key={link.id}
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            gap: 8,
            backgroundColor: colors.bg,
            borderRadius: RADIUS.control,
            padding: 8,
          }}
        >
          <View style={{ flex: 1 }}>
            <Txt size={13} numberOfLines={1}>
              {link.summary
                ? transactionTitle(link.summary)
                : link.staged
                  ? "Staged import row"
                  : "Saved transaction"}
            </Txt>
            <Txt muted size={11} numberOfLines={1}>
              {link.summary
                ? shortDate(link.summary.date)
                : `#${link.id.slice(-6)}`}
              {link.staged ? " · not imported yet" : ""}
            </Txt>
          </View>
          {link.amount !== null && (
            <Txt bold size={13} style={{ color: colors.purple }}>
              {formatMoney(link.amount, link.summary?.currency || "SGD")}
            </Txt>
          )}
        </View>
      ))}
    </View>
  );
}

function Value({
  diff,
  side,
  currency,
  references,
}: {
  diff: FieldDiff;
  side: "before" | "after";
  currency: string;
  references: PreviewReferences;
}) {
  const value = diff[side];
  if (diff.key === "category") return <Chip value={categoryChip(value)} />;
  if (diff.key === "linkage")
    return <Linkage value={value} references={references} />;
  if (diff.key === "accountIdentifier" && value)
    return (
      <Chip
        value={{
          name: previewAccountName(String(value), references),
          color: references.accounts?.[String(value)] || null,
        }}
      />
    );
  return (
    <Txt muted={side === "before"}>
      {fieldText(diff.key, value, currency, formatMoney)}
    </Txt>
  );
}

/** Reimbursement links the edit adds, removes or re-allocates, with both ends. */
function LinkChanges({ changes }: { changes: LinkChange[] }) {
  const { colors } = useTheme();
  if (!changes.length) return null;
  return (
    <Card>
      <Txt bold>
        {changes.length === 1
          ? "1 reimbursement link"
          : `${changes.length} reimbursement links`}
      </Txt>
      {changes.map((change, index) => {
        const view = linkChangeView(change, formatMoney);
        const end = (e: typeof view.from) => (
          <View>
            <Txt size={13} numberOfLines={1}>
              {e.title}
            </Txt>
            <Txt muted size={11} numberOfLines={2}>
              {e.detail}
            </Txt>
          </View>
        );
        return (
          <View
            key={index}
            style={{
              gap: 6,
              borderTopWidth: 1,
              borderColor: colors.line,
              paddingTop: 10,
            }}
          >
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <Label>{view.heading}</Label>
              <Txt
                bold
                size={13}
                style={{
                  color: change.change === "removed" ? colors.muted : colors.purple,
                  textDecorationLine:
                    change.change === "removed" ? "line-through" : "none",
                }}
              >
                {view.amount}
              </Txt>
            </View>
            {end(view.from)}
            <Txt muted size={12}>
              ↓ {view.verb}
            </Txt>
            <View
              style={{
                backgroundColor: colors.tint,
                borderRadius: RADIUS.control,
                padding: 8,
              }}
            >
              {end(view.to)}
            </View>
            {view.leftover && (
              <Txt muted size={12}>
                {view.leftover}
              </Txt>
            )}
          </View>
        );
      })}
    </Card>
  );
}

function TransactionEdits({ preview }: { preview: any }) {
  const { colors } = useTheme();
  const references: PreviewReferences = preview.references || {};
  const groups = groupTransactionChanges(preview.changes || []);
  const links: LinkChange[] = preview.linkChanges || [];
  if (!groups.length && !links.length)
    return <Txt muted>Nothing would change.</Txt>;
  return (
    <>
      <LinkChanges changes={links} />
      {groups.map((group, index) => {
        const currency = group.transactions[0]?.currency || "SGD";
        return (
          <Card key={index}>
            <Txt bold>
              {group.transactions.length === 1
                ? "1 transaction"
                : `${group.transactions.length} transactions`}
            </Txt>
            {group.diffs.map((diff) => (
              <View
                key={diff.key}
                style={{
                  gap: 6,
                  borderTopWidth: 1,
                  borderColor: colors.line,
                  paddingTop: 10,
                }}
              >
                <Label>{FIELD_LABELS[diff.key] || diff.key}</Label>
                <View style={{ gap: 4 }}>
                  <Value
                    diff={diff}
                    side="before"
                    currency={currency}
                    references={references}
                  />
                  <Txt muted size={12}>
                    ↓
                  </Txt>
                  <View
                    style={{
                      backgroundColor: colors.tint,
                      borderRadius: RADIUS.control,
                      padding: 8,
                    }}
                  >
                    <Value
                      diff={diff}
                      side="after"
                      currency={currency}
                      references={references}
                    />
                  </View>
                </View>
              </View>
            ))}
            <View style={{ borderTopWidth: 1, borderColor: colors.line }}>
              {group.transactions.map((t) => (
                <TransactionRow key={t.id} item={t} />
              ))}
            </View>
          </Card>
        );
      })}
    </>
  );
}

function Summary({
  value,
  hide = [],
}: {
  value: Record<string, unknown>;
  hide?: string[];
}) {
  const { colors } = useTheme();
  return (
    <View>
      {Object.entries(value || {})
        .filter(([k, v]) => !hide.includes(k) && v !== undefined)
        .map(([key, item]) => (
          <View
            key={key}
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              gap: 12,
              paddingVertical: 6,
              borderBottomWidth: 1,
              borderColor: colors.line,
            }}
          >
            <Txt muted size={13}>
              {summaryLabel(key)}
            </Txt>
            <Txt size={13} style={{ flexShrink: 1, textAlign: "right" }}>
              {summaryValue(item)}
            </Txt>
          </View>
        ))}
    </View>
  );
}

function MiniTransaction({ t }: { t: any }) {
  const { colors } = useTheme();
  const { income, value } = signedAmount(t || {});
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Txt size={13} numberOfLines={1}>
        {transactionTitle(t || {})}
      </Txt>
      <Txt muted size={11}>
        {shortDate(t?.date)}
      </Txt>
      <Txt bold size={13} style={{ color: income ? colors.green : colors.red }}>
        {income ? "+" : "−"}
        {formatMoney(value, t?.currency || "SGD")}
      </Txt>
    </View>
  );
}

function CommitDrafts({ preview }: { preview: any }) {
  const { colors } = useTheme();
  return (
    <>
      {(preview.drafts || []).map((draft: any) => (
        <Card key={draft.draftId}>
          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <Txt bold numberOfLines={1} style={{ flex: 1 }}>
              {draft.filename || "Staged import"}
            </Txt>
            <Txt
              bold
              size={12}
              style={{ color: draft.valid ? colors.green : colors.red }}
            >
              {draft.valid ? "Ready" : "Blocked"}
            </Txt>
          </View>
          {draft.summary && <Summary value={draft.summary} />}
          {(draft.errors || []).map((e: any, i: number) => (
            <Txt key={`e${i}`} style={{ color: colors.red }}>
              ⚠ {e.message || summaryValue(e)}
            </Txt>
          ))}
          {(draft.warnings || []).map((w: any, i: number) => (
            <Txt key={`w${i}`} muted>
              ⚠ {w.message || summaryValue(w)}
            </Txt>
          ))}
        </Card>
      ))}
      {Array.isArray(preview.duplicates) && preview.duplicates.length > 0 && (
        <Card>
          <Txt bold>
            {preview.duplicates.length} possible{" "}
            {preview.duplicates.length === 1 ? "duplicate" : "duplicates"}
          </Txt>
          {preview.duplicates.map((d: any, i: number) => (
            <View
              key={i}
              style={{
                flexDirection: "row",
                gap: 12,
                borderTopWidth: 1,
                borderColor: colors.line,
                paddingTop: 8,
              }}
            >
              <MiniTransaction t={d.row} />
              <MiniTransaction t={d.match} />
            </View>
          ))}
        </Card>
      )}
    </>
  );
}

function RuleCard({ rule, label }: { rule: any; label?: string }) {
  const summary = ruleSummary(rule);
  if (!summary) return null;
  return (
    <Card>
      {!!label && <Label>{label}</Label>}
      <Txt bold>{summary.name}</Txt>
      <Label>When</Label>
      {summary.conditions.map((c) => (
        <Txt key={c}>{c}</Txt>
      ))}
      <Label>Then</Label>
      {summary.effects.map((e) => (
        <Txt key={e} bold>
          {e}
        </Txt>
      ))}
      <Txt muted size={12}>
        {summary.enabled ? "Enabled" : "Disabled"} · applies to future imports
        only
      </Txt>
    </Card>
  );
}

/** Re-staging or discarding staged imports: a few figures and the rows affected. */
function DraftChange({ preview }: { preview: any }) {
  return (
    <Card>
      <Summary value={preview.facts || {}} />
      {(preview.lists || []).map((list: { heading: string; items: string[] }) => (
        <View key={list.heading} style={{ gap: 4 }}>
          <Label>{list.heading}</Label>
          {list.items.map((item, i) => (
            <Txt key={i} size={13}>
              {item}
            </Txt>
          ))}
        </View>
      ))}
      {preview.note ? (
        <Txt muted size={12}>
          {preview.note}
        </Txt>
      ) : null}
    </Card>
  );
}

/** Trip and duplicate proposals (chat/tools/trip-actions.ts) share the figures-and-lists preview. */
const TRIP_KINDS = ["create_trip", "trip_links", "trip_fundings", "trip_splits", "resolve_duplicate"];

/** Readable body for any approval proposal; never raw JSON. */
/** A screenshot's repayments: each payment, how sure the match is, and what Fortuna suggested. */
function RepaymentRows({ preview }: { preview: RepaymentsPreview }) {
  return (
    <Card>
      {(preview.rows || []).map((row) => {
        const suggested = choiceOptions(row).find((option) => option.key === choiceKey(row.choice));
        return (
          <View key={row.index} style={{ gap: 2, paddingVertical: 4 }}>
            <Txt bold size={14}>{paymentLine(row)} · {ROW_STATUS[row.status]}</Txt>
            <Txt muted size={12}>{[suggested?.label, row.status !== "certain" ? row.reason : ""].filter(Boolean).join(" · ")}</Txt>
          </View>
        );
      })}
    </Card>
  );
}

export function ProposalView({ proposal }: { proposal: Proposal }) {
  const preview = proposal.preview || {};
  if (proposal.kind === MARK_KIND) return <MarkReimbursableView preview={preview} />;
  if (proposal.kind === REPAYMENT_CHANGE_KIND) return <RepaymentChangeView preview={preview} />;
  if (proposal.kind === REPAYMENTS_KIND) return <RepaymentRows preview={preview} />;
  if (proposal.kind === "edit_transactions" || preview.changes)
    return <TransactionEdits preview={preview} />;
  if (proposal.kind === "commit_drafts")
    return <CommitDrafts preview={preview} />;
  if (proposal.kind === "restage_draft" || proposal.kind === "discard_draft" || TRIP_KINDS.includes(proposal.kind))
    return <DraftChange preview={preview} />;
  if (proposal.kind === "create_account" || proposal.kind === "create_category")
    return (
      <Card>
        <Label>
          {proposal.kind === "create_account" ? "New account" : "New category"}
        </Label>
        <Chip
          value={{
            name: preview.after?.accountIdentifier
              ? accountDisplay(preview.after)
              : preview.after?.name,
            color: preview.after?.color,
          }}
        />
      </Card>
    );
  if (proposal.kind === "update_import_rule")
    return (
      <>
        {preview.before && <RuleCard rule={preview.before} label="Current" />}
        <RuleCard
          rule={{ ...(preview.before || {}), ...(preview.after || {}) }}
          label={preview.before ? "New" : undefined}
        />
      </>
    );
  const details = preview.details || {};
  // Older conversations still show retain_fixture proposals from before every statement was kept.
  if (proposal.kind === "retain_fixture")
    return (
      <Card>
        {(details.files || []).map((f: any) => (
          <View
            key={f.filename}
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <Txt numberOfLines={1} style={{ flex: 1 }}>
              {f.filename}
            </Txt>
          </View>
        ))}
      </Card>
    );
  const { title: _title, ...rest } = proposal.kind.endsWith("_parser")
    ? { title: "", ...details }
    : preview;
  return (
    <Card>
      <Summary
        value={rest}
        hide={["testReport", "sourceCode", "specification", "versions"]}
      />
      {details.testReport && (
        <>
          <Label>Test results</Label>
          <Summary value={details.testReport} />
        </>
      )}
    </Card>
  );
}
