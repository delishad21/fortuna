/**
 * Design exploration, round 2: eight transaction-row designs that keep a
 * stripe on the row's left edge in the category's colour and show the account
 * another way, each on the Transactions list, the staged import rows and the
 * Review rows (frontend/shared/dev/transactionSamplesRound2). App.tsx shows it
 * only in a dev web build at /dev/transaction-styles-2 (?design=1..8,
 * ?view=list|staged|review, ?theme=dark); nothing in the app uses it.
 */
import React, { useEffect, type ReactNode } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  amountOf,
  isIncome,
  originalText,
  plainAmount,
  sampleDays,
  sampleFlag,
  type SampleTransaction,
} from "../../../frontend/shared/dev/transactionSamples";
import {
  accountFill,
  accountKind,
  accountWithCard,
  reviewNote,
  ROUND2_NAMES,
  sampleByAccount,
  SAMPLE_LEGEND,
  SAMPLE_REVIEW,
  SAMPLE_STAGED,
  shortAccount,
  stateTone,
  stripeOf,
} from "../../../frontend/shared/dev/transactionSamplesRound2";
import { deepFill, luminance } from "../../../frontend/shared/tint";
import { Button, Checkbox, Dot, Group, RADIUS, Txt, cardDepth, useTheme } from "../ui";
import { Logo, internal, linkText } from "./transactionStyles";

// ---------------------------------------------------------------- shared

type Tone = "amber" | "red" | "purple" | "neutral" | "green";
interface Note {
  text: string;
  tone: Tone;
  icon?: any;
}
/** What the staged and Review views add to a design's row. */
interface Ctx {
  lead?: ReactNode;
  note?: Note;
  dim?: boolean;
  ring?: "red" | "purple";
  tint?: boolean;
  needsLabel?: boolean;
  /** The bank's raw text, shown where the design has room (staging needs it). */
  desc?: string;
  below?: ReactNode;
  /** Statement: print the date on this row. */
  showDate?: boolean;
}
type RowProps = { t: SampleTransaction; ctx?: Ctx };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const dayParts = (date: string) => {
  const d = new Date(`${date}T12:00:00`);
  return { day: d.getDate(), month: MONTHS[d.getMonth()], weekday: WEEKDAYS[d.getDay()] };
};
const shortDay = (date: string) => {
  const p = dayParts(date);
  return `${p.weekday.slice(0, 3)}, ${p.day} ${p.month}`;
};
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${plainAmount(n)}`;

function useToneColor() {
  const { colors } = useTheme();
  return (tone: Tone) =>
    tone === "amber"
      ? colors.amber
      : tone === "red"
        ? colors.red
        : tone === "purple"
          ? colors.purple
          : tone === "green"
            ? colors.green
            : colors.muted;
}

/** The note a row shows: the view's state, else a flag, else the foreign amount or the link. */
function noteOf(t: SampleTransaction, ctx?: Ctx): Note | null {
  if (ctx?.note) return ctx.note;
  const flag = sampleFlag(t);
  if (flag) return { text: flag.text, tone: flag.tone };
  const plain = originalText(t) || linkText(t);
  return plain ? { text: plain, tone: "neutral" } : null;
}

function NoteText({ note, size = 11 }: { note: Note | null; size?: number }) {
  const tone = useToneColor();
  if (!note) return null;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 0 }}>
      {note.icon && <Ionicons name={note.icon} size={size} color={tone(note.tone)} />}
      <Txt size={size} style={{ color: tone(note.tone) }} numberOfLines={1}>
        {note.text}
      </Txt>
    </View>
  );
}

/** The row's name: its label, or "Add a label" while it needs one. */
function Name({ t, ctx, size = 15, font, style }: RowProps & { size?: number; font?: string; style?: any }) {
  const { colors } = useTheme();
  if (ctx?.needsLabel)
    return (
      <Txt size={size} numberOfLines={1} style={[{ color: colors.amber, fontStyle: "italic" }, style]}>
        Add a label
      </Txt>
    );
  return (
    <Txt bold size={size} numberOfLines={1} style={[font ? { fontFamily: font } : null, style]}>
      {t.label}
    </Txt>
  );
}

function Desc({ ctx }: { ctx?: Ctx }) {
  if (!ctx?.desc) return null;
  return (
    <Txt muted size={10} numberOfLines={1} style={{ fontFamily: "DMMono_400Regular" }}>
      {ctx.desc}
    </Txt>
  );
}

function Money({ t, size = 15, font, mono }: { t: SampleTransaction; size?: number; font?: string; mono?: boolean }) {
  const { colors } = useTheme();
  return (
    <Txt
      figure
      size={size}
      style={[
        { color: internal(t) ? colors.muted : isIncome(t) ? colors.green : colors.text },
        font ? { fontFamily: font } : null,
        mono ? { fontFamily: "DMMono_400Regular", fontVariant: ["tabular-nums"] } : null,
      ]}
    >
      {isIncome(t) ? "+" : internal(t) ? "" : "−"}
      {plainAmount(amountOf(t))}
    </Txt>
  );
}

/**
 * The row's frame: the category stripe on the left edge, the duplicate or
 * selection ring, the selected tint and the dimming of a row left out.
 */
function frameStyle(t: SampleTransaction, ctx: Ctx | undefined, colors: any) {
  return {
    borderLeftWidth: 4,
    borderLeftColor: stripeOf(t),
    ...(ctx?.ring
      ? {
          borderTopWidth: 1.5,
          borderRightWidth: 1.5,
          borderBottomWidth: 1.5,
          borderTopColor: ctx.ring === "red" ? colors.red : colors.purple,
          borderRightColor: ctx.ring === "red" ? colors.red : colors.purple,
          borderBottomColor: ctx.ring === "red" ? colors.red : colors.purple,
        }
      : {}),
    backgroundColor: ctx?.tint ? colors.tint : undefined,
    opacity: ctx?.dim ? 0.55 : 1,
  };
}

/** Stripe and states around a row's content, with anything the view adds below it. */
function Shell({ t, ctx, children, pad = { v: 11, h: 12 }, style }: RowProps & { children: ReactNode; pad?: { v: number; h: number }; style?: any }) {
  const { colors } = useTheme();
  return (
    <View style={[frameStyle(t, ctx, colors), style]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: pad.v, paddingHorizontal: pad.h }}>
        {ctx?.lead}
        {children}
      </View>
      {ctx?.below && <View style={{ paddingHorizontal: pad.h, paddingBottom: pad.v, marginTop: -4 }}>{ctx.below}</View>}
    </View>
  );
}

/** The colour mixed toward white (amount 0–1 of white), as hex. */
const lighten = (color: string, amount: number) =>
  `#${[1, 3, 5].map((i) => Math.round(parseInt(color.slice(i, i + 2), 16) * (1 - amount) + 255 * amount).toString(16).padStart(2, "0")).join("")}`;
/** Readable account colour as text: deepened in light mode; in dark mode as it is, lifted when it's too dark to read. */
const accountInk = (t: SampleTransaction, isDark: boolean) =>
  isDark ? ((luminance(t.account.color) ?? 1) < 0.12 ? lighten(t.account.color, 0.45) : t.account.color) : deepFill(t.account.color);

function Legend() {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, paddingHorizontal: 4, marginBottom: 6 }}>
      {SAMPLE_LEGEND.map((a) => (
        <View key={a.id} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Dot color={a.color} size={8} />
          <Txt muted size={11}>
            {shortAccount({ account: a })}
          </Txt>
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- 1 · Badge

function BadgeLogo({ t }: { t: SampleTransaction }) {
  const { colors } = useTheme();
  return (
    <View style={{ width: 38, height: 38 }}>
      <Logo t={t} size={38} />
      <View
        style={{
          position: "absolute",
          right: -4,
          bottom: -4,
          width: 17,
          height: 17,
          borderRadius: 9,
          borderWidth: 2,
          borderColor: colors.card,
          backgroundColor: accountFill(t),
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Txt bold size={8} style={{ color: "#FFFFFF", lineHeight: 10 }}>
          {shortAccount(t)[0]}
        </Txt>
      </View>
    </View>
  );
}

function BadgeRow({ t, ctx }: RowProps) {
  return (
    <Shell t={t} ctx={ctx}>
      <BadgeLogo t={t} />
      <View style={{ flex: 1, gap: 2, marginLeft: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 10 }}>
          <Name t={t} ctx={ctx} style={{ flex: 1 }} />
          <Money t={t} />
        </View>
        <Desc ctx={ctx} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Txt muted size={12} numberOfLines={1} style={{ flex: 1 }}>
            {t.category.name}
          </Txt>
          <NoteText note={noteOf(t, ctx)} />
        </View>
      </View>
    </Shell>
  );
}

function BadgeList() {
  return (
    <View style={{ gap: 14 }}>
      {sampleDays().map((day) => (
        <View key={day.date} style={{ gap: 6 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 4 }}>
            <Txt bold size={13}>
              {shortDay(day.date)}
            </Txt>
            <Txt muted size={12}>
              Spent <Txt figure size={12}>{plainAmount(day.spent)}</Txt>
            </Txt>
          </View>
          <Group>
            {day.rows.map((t) => (
              <BadgeRow key={t.id} t={t} />
            ))}
          </Group>
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- 2 · Statement

const MONO = "DMMono_400Regular";

function NetworkMark({ t }: { t: SampleTransaction }) {
  const { colors } = useTheme();
  if (!t.card)
    return (
      <Txt muted size={11} style={{ fontFamily: MONO }}>
        {shortAccount(t).toUpperCase()}
      </Txt>
    );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <View style={{ borderWidth: 1, borderColor: colors.faint, borderRadius: 2, paddingHorizontal: 2 }}>
        <Txt bold size={7} style={{ color: colors.muted, lineHeight: 10, letterSpacing: 0.5 }}>
          {(t.card.network || "card").toUpperCase()}
        </Txt>
      </View>
      <Txt muted size={11} style={{ fontFamily: MONO }}>
        {t.card.last4}
      </Txt>
    </View>
  );
}

function StatementRow({ t, ctx }: RowProps) {
  const p = dayParts(t.date);
  const note = noteOf(t, ctx);
  return (
    <Shell t={t} ctx={ctx} pad={{ v: 7, h: 10 }}>
      <View style={{ width: 30, alignItems: "center" }}>
        {ctx?.showDate && (
          <>
            <Txt size={16} style={{ fontFamily: MONO, lineHeight: 18 }}>
              {String(p.day).padStart(2, "0")}
            </Txt>
            <Txt muted size={9} style={{ fontFamily: MONO, lineHeight: 11 }}>
              {p.month.toUpperCase()}
            </Txt>
          </>
        )}
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <Name t={t} ctx={ctx} size={14} />
        <Desc ctx={ctx} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <NetworkMark t={t} />
          <Txt muted size={11} numberOfLines={1} style={{ fontFamily: MONO, flexShrink: 1 }}>
            · {t.category.name}
          </Txt>
          <View style={{ flex: 1 }} />
          {note && note.tone !== "neutral" && <NoteText note={note} size={10} />}
        </View>
      </View>
      <View style={{ alignItems: "flex-end" }}>
        <Money t={t} size={14} mono />
        {!!originalText(t) && (
          <Txt muted size={10} style={{ fontFamily: MONO }}>
            {originalText(t)}
          </Txt>
        )}
      </View>
    </Shell>
  );
}

function StatementCard({ children }: { children: ReactNode }) {
  const { colors, isDark } = useTheme();
  return (
    <View style={{ borderRadius: RADIUS.card, borderWidth: 1, overflow: "hidden", backgroundColor: colors.card, ...cardDepth(colors, isDark) }}>
      {children}
    </View>
  );
}

function StatementList() {
  const { colors } = useTheme();
  return (
    <StatementCard>
      {sampleDays().map((day, d) => (
        <View key={day.date} style={{ borderTopWidth: d ? 1 : 0, borderColor: colors.line }}>
          {day.rows.map((t, i) => (
            <View key={t.id} style={{ borderTopWidth: i ? 1 : 0, borderColor: colors.line }}>
              <StatementRow t={t} ctx={{ showDate: i === 0 }} />
            </View>
          ))}
          <View
            style={{
              flexDirection: "row",
              justifyContent: "flex-end",
              gap: 8,
              paddingHorizontal: 10,
              paddingVertical: 6,
              backgroundColor: colors.sunken,
              borderTopWidth: 1,
              borderColor: colors.line,
            }}
          >
            <Txt muted size={11} style={{ fontFamily: MONO }}>
              Day total
            </Txt>
            <Txt size={11} style={{ fontFamily: MONO }}>
              {signed(day.net)}
            </Txt>
          </View>
        </View>
      ))}
    </StatementCard>
  );
}

function StatementFrame({ rows }: { rows: { t: SampleTransaction; ctx: Ctx }[] }) {
  const { colors } = useTheme();
  return (
    <StatementCard>
      {rows.map(({ t, ctx }, i) => (
        <View key={t.id} style={{ borderTopWidth: i ? 1 : 0, borderColor: colors.line }}>
          <StatementRow t={t} ctx={{ ...ctx, showDate: i === 0 || rows[i - 1].t.date !== t.date }} />
        </View>
      ))}
    </StatementCard>
  );
}

// ---------------------------------------------------------------- 3 · Calendar

function AccountChip({ t }: { t: SampleTransaction }) {
  return (
    <View style={{ backgroundColor: accountFill(t), borderRadius: RADIUS.chip, paddingHorizontal: 5, paddingVertical: 1 }}>
      <Txt bold size={10} style={{ color: "#FFFFFF", lineHeight: 14 }}>
        {t.card ? `${shortAccount(t)} ${t.card.last4}` : shortAccount(t)}
      </Txt>
    </View>
  );
}

function CalendarRow({ t, ctx }: RowProps) {
  return (
    <Shell t={t} ctx={ctx} pad={{ v: 12, h: 12 }}>
      <Logo t={t} size={36} round />
      <View style={{ flex: 1, gap: 2 }}>
        <Name t={t} ctx={ctx} size={14} />
        <Desc ctx={ctx} />
        <Txt muted size={12} numberOfLines={1}>
          {t.category.name}
        </Txt>
        {noteOf(t, ctx) && <NoteText note={noteOf(t, ctx)} />}
      </View>
      <View style={{ alignItems: "flex-end", gap: 4 }}>
        <Money t={t} size={17} />
        <AccountChip t={t} />
      </View>
    </Shell>
  );
}

function CalendarList() {
  return (
    <View style={{ gap: 14 }}>
      {sampleDays().map((day) => {
        const p = dayParts(day.date);
        return (
          <View key={day.date} style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ width: 44, alignItems: "center", paddingTop: 4 }}>
              <Txt style={{ fontFamily: "Montserrat_700Bold", fontSize: 24, lineHeight: 28 }}>{p.day}</Txt>
              <Txt caps muted>
                {p.weekday.slice(0, 3)}
              </Txt>
              <Txt muted size={10} style={{ fontVariant: ["tabular-nums"], marginTop: 4 }}>
                −{plainAmount(day.spent)}
              </Txt>
            </View>
            <Group style={{ flex: 1 }}>
              {day.rows.map((t) => (
                <CalendarRow key={t.id} t={t} />
              ))}
            </Group>
          </View>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------- 4 · Wallets

function WalletRow({ t, ctx }: RowProps) {
  const p = dayParts(t.date);
  return (
    <Shell t={t} ctx={ctx} pad={{ v: 8, h: 10 }}>
      <View style={{ width: 24, alignItems: "center" }}>
        <Txt bold size={13} style={{ lineHeight: 15 }}>
          {p.day}
        </Txt>
        <Txt muted size={10} style={{ lineHeight: 12 }}>
          {p.month}
        </Txt>
      </View>
      <Logo t={t} size={28} />
      <View style={{ flex: 1 }}>
        <Name t={t} ctx={ctx} size={14} />
        <Desc ctx={ctx} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Txt muted size={12} numberOfLines={1} style={{ flexShrink: 1 }}>
            {t.category.name}
          </Txt>
          <NoteText note={noteOf(t, ctx)} />
        </View>
      </View>
      <Money t={t} size={14} />
    </Shell>
  );
}

function WalletCard({ group, children }: { group: ReturnType<typeof sampleByAccount>[number]; children: ReactNode }) {
  const { colors, isDark } = useTheme();
  const fill = deepFill(group.account.color);
  return (
    <View style={{ borderRadius: RADIUS.card, borderWidth: 1, overflow: "hidden", backgroundColor: colors.card, ...cardDepth(colors, isDark) }}>
      <View style={{ backgroundColor: fill, paddingHorizontal: 12, paddingVertical: 9, flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Txt bold size={13} numberOfLines={1} style={{ color: "#FFFFFF", flex: 1 }}>
          {group.account.name}
          {group.card ? `  ·· ${group.card.last4}` : ""}
        </Txt>
        <Txt size={11} style={{ color: "rgba(255,255,255,0.82)" }}>
          {group.rows.length} · {group.spent > 0 ? "Spent" : "In"}{" "}
          <Txt figure size={12} style={{ color: "#FFFFFF" }}>
            {plainAmount(group.spent > 0 ? group.spent : group.in)}
          </Txt>
        </Txt>
      </View>
      {children}
    </View>
  );
}

function WalletsList() {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 12 }}>
      {sampleByAccount().map((group) => (
        <WalletCard key={group.account.id} group={group}>
          {group.rows.map((t, i) => (
            <View key={t.id} style={{ borderTopWidth: i ? 1 : 0, borderColor: colors.line }}>
              <WalletRow t={t} />
            </View>
          ))}
        </WalletCard>
      ))}
    </View>
  );
}

function WalletsFrame({ rows }: { rows: { t: SampleTransaction; ctx: Ctx }[] }) {
  const { colors } = useTheme();
  const groups = sampleByAccount(rows.map((r) => r.t));
  return (
    <View style={{ gap: 12 }}>
      {groups.map((group) => (
        <WalletCard key={group.account.id} group={group}>
          {group.rows.map((t, i) => (
            <View key={t.id} style={{ borderTopWidth: i ? 1 : 0, borderColor: colors.line }}>
              <WalletRow t={t} ctx={rows.find((r) => r.t === t)!.ctx} />
            </View>
          ))}
        </WalletCard>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- 5 · Bookends

function BookendRow({ t, ctx }: RowProps) {
  const { colors, isDark } = useTheme();
  return (
    <Shell
      t={t}
      ctx={ctx}
      style={{
        borderRadius: RADIUS.card,
        overflow: "hidden",
        backgroundColor: ctx?.tint ? colors.tint : colors.card,
        ...cardDepth(colors, isDark),
        borderTopWidth: ctx?.ring ? 1.5 : 1,
        borderBottomWidth: ctx?.ring ? 1.5 : 1,
        borderLeftWidth: 4,
        borderLeftColor: stripeOf(t),
        borderRightWidth: 3,
        borderRightColor: t.account.color,
        ...(ctx?.ring ? { borderTopColor: ctx.ring === "red" ? colors.red : colors.purple, borderBottomColor: ctx.ring === "red" ? colors.red : colors.purple } : {}),
      }}
    >
      <Logo t={t} size={36} />
      <View style={{ flex: 1, gap: 1 }}>
        <Name t={t} ctx={ctx} size={14} />
        <Desc ctx={ctx} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Txt muted size={12} numberOfLines={1} style={{ flexShrink: 1 }}>
            {t.category.name}
            {t.time ? ` · ${t.time}` : ""}
          </Txt>
          <NoteText note={noteOf(t, ctx)} />
        </View>
      </View>
      <Money t={t} />
    </Shell>
  );
}

function BookendsList() {
  const { colors } = useTheme();
  return (
    <View>
      <Legend />
      {sampleDays().map((day) => {
        const p = dayParts(day.date);
        return (
          <View key={day.date} style={{ gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 14, paddingBottom: 2, paddingHorizontal: 2 }}>
              <Txt bold size={10} style={{ letterSpacing: 1.2, color: colors.muted }}>
                {`${p.weekday} ${p.day} ${MONTHS_LONG[MONTHS.indexOf(p.month)]}`.toUpperCase()}
              </Txt>
              <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
              <Txt muted size={11} style={{ fontVariant: ["tabular-nums"] }}>
                {signed(day.net)}
              </Txt>
            </View>
            {day.rows.map((t) => (
              <BookendRow key={t.id} t={t} />
            ))}
          </View>
        );
      })}
    </View>
  );
}
function BookendsFrame({ rows }: { rows: { t: SampleTransaction; ctx: Ctx }[] }) {
  return (
    <View style={{ gap: 6 }}>
      <Legend />
      {rows.map(({ t, ctx }) => (
        <BookendRow key={t.id} t={t} ctx={ctx} />
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- 6 · Eyebrow

function EyebrowRow({ t, ctx }: RowProps) {
  const { isDark } = useTheme();
  return (
    <Shell t={t} ctx={ctx} pad={{ v: 14, h: 12 }}>
      <Logo t={t} size={44} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt bold size={10} numberOfLines={1} style={{ color: accountInk(t, isDark), letterSpacing: 1.2, lineHeight: 13 }}>
          {accountWithCard(t).toUpperCase()}
        </Txt>
        <Name t={t} ctx={ctx} size={16} font="Montserrat_600SemiBold" />
        <Desc ctx={ctx} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Txt muted size={12} numberOfLines={1} style={{ flexShrink: 1 }}>
            {t.category.name}
          </Txt>
          {noteOf(t, ctx) && <Txt muted size={12}>·</Txt>}
          <NoteText note={noteOf(t, ctx)} size={12} />
        </View>
      </View>
      <View style={{ alignSelf: "flex-start", paddingTop: 12 }}>
        <Money t={t} size={18} font="Montserrat_600SemiBold" />
      </View>
    </Shell>
  );
}

function EyebrowList() {
  return (
    <View style={{ gap: 18 }}>
      {sampleDays().map((day) => {
        const p = dayParts(day.date);
        return (
          <View key={day.date} style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8, paddingHorizontal: 4 }}>
              <Txt style={{ fontFamily: "Montserrat_700Bold", fontSize: 20, lineHeight: 26 }}>{p.weekday}</Txt>
              <Txt muted size={13}>
                {p.day} {p.month}
              </Txt>
              <View style={{ flex: 1 }} />
              <Txt muted size={12}>
                <Txt figure size={13}>{plainAmount(day.spent)}</Txt> spent
              </Txt>
            </View>
            <Group>
              {day.rows.map((t) => (
                <EyebrowRow key={t.id} t={t} />
              ))}
            </Group>
          </View>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------- 7 · Timeline

function TimelineRow({ t, ctx }: RowProps) {
  const { colors, isDark } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <View style={{ width: 18, alignItems: "center" }}>
        <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: t.account.color, borderWidth: 2, borderColor: colors.bg }} />
      </View>
      <Shell
        t={t}
        ctx={ctx}
        pad={{ v: 9, h: 10 }}
        style={{
          flex: 1,
          marginLeft: 4,
          borderRadius: RADIUS.card,
          overflow: "hidden",
          backgroundColor: ctx?.tint ? colors.tint : colors.card,
          ...cardDepth(colors, isDark),
          borderTopWidth: ctx?.ring ? 1.5 : 1,
          borderRightWidth: ctx?.ring ? 1.5 : 1,
          borderBottomWidth: ctx?.ring ? 1.5 : 1,
          borderLeftWidth: 4,
          borderLeftColor: stripeOf(t),
          ...(ctx?.ring
            ? {
                borderTopColor: ctx.ring === "red" ? colors.red : colors.purple,
                borderRightColor: ctx.ring === "red" ? colors.red : colors.purple,
                borderBottomColor: ctx.ring === "red" ? colors.red : colors.purple,
              }
            : {}),
        }}
      >
        <View style={{ width: 84, alignItems: "flex-end", paddingLeft: 4 }}>
          <Money t={t} size={14} />
          {!!originalText(t) && (
            <Txt muted size={10}>
              {originalText(t)}
            </Txt>
          )}
        </View>
        <View style={{ flex: 1, gap: 1, marginLeft: 4 }}>
          <Name t={t} ctx={ctx} size={14} />
          <Desc ctx={ctx} />
          <Txt muted size={11} numberOfLines={1}>
            {t.category.name}
            {t.time ? ` · ${t.time}` : ""}
          </Txt>
          {(() => {
            const note = noteOf(t, ctx);
            return note && note.tone !== "neutral" ? <NoteText note={note} /> : null;
          })()}
        </View>
        <Logo t={t} size={24} />
      </Shell>
    </View>
  );
}

/** The timeline's line, behind the account dots. */
function TimelineTrack({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View>
      <View style={{ position: "absolute", left: 8, top: 0, bottom: 0, width: 2, backgroundColor: colors.line }} />
      {children}
    </View>
  );
}

function TimelineList() {
  const { colors } = useTheme();
  return (
    <View>
      <Legend />
      <TimelineTrack>
        {sampleDays().map((day) => (
          <View key={day.date} style={{ gap: 6, paddingBottom: 10 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 8 }}>
              <View style={{ width: 18, alignItems: "center" }}>
                <View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: colors.muted, backgroundColor: colors.bg }} />
              </View>
              <Txt bold size={13}>
                {shortDay(day.date)}
              </Txt>
              <Txt muted size={12}>
                spent <Txt figure size={12}>{plainAmount(day.spent)}</Txt>
              </Txt>
            </View>
            {day.rows.map((t) => (
              <TimelineRow key={t.id} t={t} />
            ))}
          </View>
        ))}
      </TimelineTrack>
    </View>
  );
}

function TimelineFrame({ rows }: { rows: { t: SampleTransaction; ctx: Ctx }[] }) {
  return (
    <View>
      <Legend />
      <TimelineTrack>
        <View style={{ gap: 6, paddingVertical: 4 }}>
          {rows.map(({ t, ctx }) => (
            <TimelineRow key={t.id} t={t} ctx={ctx} />
          ))}
        </View>
      </TimelineTrack>
    </View>
  );
}

// ---------------------------------------------------------------- 8 · Glyph

function AccountGlyph({ t }: { t: SampleTransaction }) {
  const { isDark } = useTheme();
  const kind = accountKind(t);
  const icon = kind === "card" ? "card" : kind === "wallet" ? "wallet" : "business";
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Ionicons name={icon} size={12} color={accountInk(t, isDark)} />
      <Txt muted size={11}>
        {t.card ? t.card.last4 : shortAccount(t)}
      </Txt>
    </View>
  );
}

function GlyphRow({ t, ctx }: RowProps) {
  return (
    <Shell t={t} ctx={ctx} pad={{ v: 11, h: 12 }}>
      <Logo t={t} size={44} />
      <View style={{ flex: 1, gap: 2 }}>
        <Name t={t} ctx={ctx} size={15} />
        <Desc ctx={ctx} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Txt muted size={12} numberOfLines={1} style={{ flexShrink: 1 }}>
            {t.category.name}
          </Txt>
          <NoteText note={noteOf(t, ctx)} />
        </View>
      </View>
      <View style={{ alignItems: "flex-end", gap: 3 }}>
        <Money t={t} />
        <AccountGlyph t={t} />
      </View>
    </Shell>
  );
}

function GlyphList() {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      {sampleDays().map((day) => (
        <View key={day.date} style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingTop: 8 }}>
            <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
            <Txt muted size={12}>
              {shortDay(day.date)} · <Txt figure size={12} style={{ color: colors.muted }}>{signed(day.net)}</Txt>
            </Txt>
            <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
          </View>
          <Group>
            {day.rows.map((t) => (
              <GlyphRow key={t.id} t={t} />
            ))}
          </Group>
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- staged and Review

type Design = {
  List: () => React.JSX.Element;
  Row: (p: RowProps) => React.JSX.Element;
  /** How the design lays out a set of staged or Review rows; a Group by default. */
  Frame?: (p: { rows: { t: SampleTransaction; ctx: Ctx }[] }) => React.JSX.Element;
};

const DESIGNS: Design[] = [
  { List: BadgeList, Row: BadgeRow },
  { List: StatementList, Row: StatementRow, Frame: StatementFrame },
  { List: CalendarList, Row: CalendarRow },
  { List: WalletsList, Row: WalletRow, Frame: WalletsFrame },
  { List: BookendsList, Row: BookendRow, Frame: BookendsFrame },
  { List: EyebrowList, Row: EyebrowRow },
  { List: TimelineList, Row: TimelineRow, Frame: TimelineFrame },
  { List: GlyphList, Row: GlyphRow },
];

function Rows({ design, rows }: { design: Design; rows: { t: SampleTransaction; ctx: Ctx }[] }) {
  if (design.Frame) return <design.Frame rows={rows} />;
  const Row = design.Row;
  return (
    <Group>
      {rows.map(({ t, ctx }) => (
        <Row key={t.id} t={t} ctx={ctx} />
      ))}
    </Group>
  );
}

const STAGED_ICON: Record<string, any> = { suggested: "sparkles", edited: "create-outline", duplicate: "copy-outline", needs_label: "alert-circle-outline" };

function StagedView({ design }: { design: Design }) {
  const rows = SAMPLE_STAGED.map((s) => ({
    t: s.t,
    ctx: {
      lead: <Checkbox checked={s.selected} />,
      note: s.note ? { text: s.note, tone: stateTone(s.state), icon: STAGED_ICON[s.state] } : undefined,
      dim: !s.selected,
      ring: s.state === "duplicate" ? ("red" as const) : undefined,
      needsLabel: s.state === "needs_label",
      desc: s.t.description,
    } satisfies Ctx,
  }));
  return (
    <View style={{ gap: 10 }}>
      <View style={{ paddingHorizontal: 4 }}>
        <Txt bold size={15}>
          Staged · Citi Cash Back+ statement
        </Txt>
        <Txt muted size={12}>
          {SAMPLE_STAGED.length} rows · {SAMPLE_STAGED.filter((s) => s.selected).length} selected
        </Txt>
      </View>
      <Rows design={design} rows={rows} />
    </View>
  );
}

function Why({ text, action }: { text?: string; action?: string }) {
  return (
    <View style={{ gap: 6 }}>
      {!!text && (
        <Txt muted size={12}>
          <Txt bold size={12}>
            Why:{" "}
          </Txt>
          {text}
        </Txt>
      )}
      {!!action && (
        <View style={{ alignSelf: "flex-end" }}>
          <Button title={action} compact secondary icon={action === "Mark reviewed" ? "checkmark" : "link-outline"} onPress={() => {}} />
        </View>
      )}
    </View>
  );
}

function ReviewView({ design }: { design: Design }) {
  const rows = SAMPLE_REVIEW.map((r) => ({
    t: r.t,
    ctx: {
      lead: <Checkbox checked={r.selected} />,
      note: {
        text: reviewNote(r),
        tone: stateTone(r.state),
        icon: r.state === "reviewed" ? "checkmark" : r.state === "repayment" ? "git-compare-outline" : undefined,
      },
      ring: r.selected ? ("purple" as const) : undefined,
      tint: r.selected,
      below:
        r.state === "reviewed" ? undefined : <Why text={r.why} action={r.state === "repayment" ? "Link to expense" : "Mark reviewed"} />,
    } satisfies Ctx,
  }));
  return (
    <View style={{ gap: 10 }}>
      <View style={{ paddingHorizontal: 4 }}>
        <Txt bold size={15}>
          To review
        </Txt>
        <Txt muted size={12}>
          {SAMPLE_REVIEW.filter((r) => r.state !== "reviewed").length} waiting · {SAMPLE_REVIEW.filter((r) => r.selected).length} selected
        </Txt>
      </View>
      <Rows design={design} rows={rows} />
    </View>
  );
}

// ---------------------------------------------------------------- gallery

export function TransactionStylesRound2Gallery({ design, view, dark }: { design: number; view: string; dark: boolean }) {
  const { colors, setMode } = useTheme();
  useEffect(() => setMode(dark ? "dark" : "light"), [dark]);
  const index = Math.min(Math.max(1, design || 1), DESIGNS.length);
  const d = DESIGNS[index - 1];
  const shown = view === "staged" || view === "review" ? view : "list";
  return (
    <View nativeID="mock" style={{ backgroundColor: colors.bg, padding: 16, paddingTop: 12, width: 390 }}>
      <Txt muted size={11} style={{ marginBottom: 6 }}>
        Round 2 · {index} {ROUND2_NAMES[index - 1]} · {shown} · sample data
      </Txt>
      {shown === "list" ? <d.List /> : shown === "staged" ? <StagedView design={d} /> : <ReviewView design={d} />}
    </View>
  );
}
