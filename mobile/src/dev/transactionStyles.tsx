/**
 * Design exploration for the Transactions list: today's row and five
 * alternative styles, on sample data (frontend/shared/dev/transactionSamples).
 * App.tsx shows it only in a dev web build at /dev/transaction-styles
 * (?style=0..5, ?theme=dark); nothing in the app uses it.
 */
import React, { useEffect } from "react";
import { Image, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { categoryIonicon } from "../../../frontend/shared/categoryIcons";
import {
  amountOf,
  isIncome,
  originalText,
  plainAmount,
  sampleDays,
  sampleFlag,
  type SampleTransaction,
} from "../../../frontend/shared/dev/transactionSamples";
import { DateHeader, Dot, Group, IconBubble, RADIUS, TransactionRow, Txt, cardDepth, fmtDate, useTheme } from "../ui";

const LOGOS: Record<string, any> = {
  mcdonalds: require("../../assets/dev-logos/mcdonalds.png"),
  grab: require("../../assets/dev-logos/grab.png"),
  starbucks: require("../../assets/dev-logos/starbucks.png"),
  trip: require("../../assets/dev-logos/trip.png"),
  sushiro: require("../../assets/dev-logos/sushiro.png"),
  fairprice: require("../../assets/dev-logos/fairprice.png"),
  openai: require("../../assets/dev-logos/openai.png"),
  ikea: require("../../assets/dev-logos/ikea.png"),
  shopee: require("../../assets/dev-logos/shopee.png"),
  chagee: require("../../assets/dev-logos/chagee.png"),
  steam: require("../../assets/dev-logos/steam.png"),
};

/** The merchant logo on white, else the solid category tile (as TransactionThumb). */
export function Logo({ t, size = 36, round = false }: { t: SampleTransaction; size?: number; round?: boolean }) {
  const { colors } = useTheme();
  const radius = round ? size / 2 : RADIUS.control;
  if (!t.logo)
    return (
      <View style={{ borderRadius: radius, overflow: "hidden" }}>
        <IconBubble solid icon={categoryIonicon(t.category)} color={t.category.color} size={size} />
      </View>
    );
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        overflow: "hidden",
        backgroundColor: "#FFFFFF",
        borderWidth: 1,
        borderColor: colors.line,
      }}
    >
      <Image source={LOGOS[t.logo]} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
    </View>
  );
}

export const internal = (t: SampleTransaction) => t.linkage?.type === "internal";
const cardText = (t: SampleTransaction) => (t.card ? `•• ${t.card.last4}` : null);

export function Amount({ t, size = 15 }: { t: SampleTransaction; size?: number }) {
  const { colors } = useTheme();
  return (
    <Txt
      figure
      size={size}
      style={{ color: internal(t) ? colors.muted : isIncome(t) ? colors.green : colors.text }}
    >
      {isIncome(t) ? "+" : internal(t) ? "" : "−"}
      {plainAmount(amountOf(t))}
    </Txt>
  );
}

export function linkText(t: SampleTransaction) {
  if (!t.linkage || !t.linkedTo) return null;
  if (t.linkage.type === "internal") return `To ${t.linkedTo.label}`;
  if (t.linkage.type === "reimbursed") return `${plainAmount(t.linkedTo.amount)} paid back`;
  return "Pays back Sushiro";
}

export function Flag({ t }: { t: SampleTransaction }) {
  const flag = sampleFlag(t);
  if (!flag) return null;
  return (
    <Txt size={11} tone={flag.tone === "amber" ? "amber" : undefined} muted={flag.tone !== "amber"}>
      {flag.text}
    </Txt>
  );
}

const signed = (n: number) => `${n >= 0 ? "+" : "−"}${plainAmount(n)}`;

// ---------------------------------------------------------------- 0 · Today

function Today() {
  return (
    <View>
      {sampleDays().map((day) => (
        <View key={day.date}>
          <DateHeader date={day.date} right={<Txt figure muted size={12}>{signed(day.net).replace("−", "-")}</Txt>} />
          <Group>
            {day.rows.map((t) => (
              <TransactionRow
                key={t.id}
                item={{
                  ...t,
                  accountLabel: t.account.name,
                  accountColor: t.account.color,
                  reimbursable: t.reimbursable,
                  linkage: t.linkage?.type === "reimbursed" ? { type: "reimbursed", reimbursedByAllocations: [{}] } : t.linkage,
                }}
                leading={<Logo t={t} />}
                onPress={() => {}}
              />
            ))}
          </Group>
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- 1 · Quiet

function Quiet() {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 18 }}>
      {sampleDays().map((day) => (
        <View key={day.date}>
          <Txt muted size={12} style={{ paddingHorizontal: 4, marginBottom: 2 }}>
            {fmtDate(day.date, false)}
          </Txt>
          {day.rows.map((t) => (
            <View key={t.id} style={{ flexDirection: "row", alignItems: "center", gap: 12, height: 52, paddingHorizontal: 4 }}>
              <Logo t={t} size={32} />
              <Txt numberOfLines={1} style={{ flex: 1 }}>
                {t.label}
              </Txt>
              {sampleFlag(t)?.tone === "amber" && <Dot color={colors.amber} size={6} />}
              <Amount t={t} />
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- 2 · Ledger

function Ledger() {
  return (
    <View>
      {sampleDays().map((day) => (
        <View key={day.date}>
          <DateHeader date={day.date} right={<Txt figure muted size={12}>{signed(day.net)}</Txt>} />
          <Group>
            {day.rows.map((t) => {
              const flag = sampleFlag(t);
              const note = flag ? null : originalText(t) || linkText(t);
              return (
                <View key={t.id} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 11, paddingHorizontal: 12 }}>
                  <Logo t={t} size={38} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={{ flexDirection: "row", alignItems: "baseline", gap: 10 }}>
                      <Txt bold numberOfLines={1} style={{ flex: 1 }}>
                        {t.label}
                      </Txt>
                      <Amount t={t} />
                    </View>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                      <Dot color={t.category.color} size={7} />
                      <Txt muted size={12} numberOfLines={1} style={{ flex: 1 }}>
                        {t.category.name} · {t.account.name}
                      </Txt>
                      {flag ? <Flag t={t} /> : note ? <Txt muted size={11}>{note}</Txt> : null}
                    </View>
                  </View>
                </View>
              );
            })}
          </Group>
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- 3 · Daybook

function Daybook() {
  const { colors, isDark } = useTheme();
  return (
    <View style={{ gap: 14 }}>
      {sampleDays().map((day) => (
        <View
          key={day.date}
          style={{ borderRadius: RADIUS.card, borderWidth: 1, overflow: "hidden", backgroundColor: colors.card, ...cardDepth(colors, isDark) }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 12,
              paddingVertical: 9,
              backgroundColor: colors.sunken,
              borderBottomWidth: 1,
              borderColor: colors.line,
            }}
          >
            <Txt bold size={13}>
              {fmtDate(day.date, false)}
              <Txt muted size={12}>{`  ${day.rows.length} transactions`}</Txt>
            </Txt>
            <Txt muted size={12}>
              Spent <Txt figure size={12}>{plainAmount(day.spent)}</Txt>
            </Txt>
          </View>
          {day.rows.map((t, i) => (
            <View
              key={t.id}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderTopWidth: i ? 1 : 0,
                borderColor: colors.line,
              }}
            >
              <Logo t={t} size={28} />
              <View style={{ flex: 1 }}>
                <Txt size={14} numberOfLines={1}>
                  {t.label}
                </Txt>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                  <Txt muted size={11} mono>
                    {t.time}
                  </Txt>
                  <Dot color={t.category.color} size={6} />
                  <Txt muted size={11} numberOfLines={1} style={{ flexShrink: 1 }}>
                    {t.category.name}
                  </Txt>
                  <Flag t={t} />
                </View>
              </View>
              <View style={{ alignItems: "flex-end" }}>
                <Amount t={t} size={14} />
                {!!originalText(t) && (
                  <Txt muted size={10}>
                    {originalText(t)}
                  </Txt>
                )}
              </View>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- 4 · Bank app

function MiniCard({ t }: { t: SampleTransaction }) {
  return (
    <View
      style={{
        width: 34,
        height: 22,
        borderRadius: 3,
        backgroundColor: t.account.color,
        alignItems: "flex-end",
        justifyContent: "flex-end",
        padding: 3,
      }}
    >
      <Txt bold size={8} style={{ color: "#FFFFFF", lineHeight: 9 }}>
        {t.card?.last4 ?? ""}
      </Txt>
    </View>
  );
}

const dayName = (date: string) =>
  date === "2026-12-15" ? "Today" : date === "2026-12-14" ? "Yesterday" : fmtDate(date, false);

function BankApp() {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 20 }}>
      {sampleDays().map((day) => (
        <View key={day.date} style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", paddingHorizontal: 4 }}>
            <Txt style={{ fontFamily: "Montserrat_700Bold", fontSize: 19, lineHeight: 24 }}>{dayName(day.date)}</Txt>
            <Txt muted size={12}>
              Spent <Txt figure size={14}>{plainAmount(day.spent)}</Txt>
            </Txt>
          </View>
          <Group>
            {day.rows.map((t) => (
              <View key={t.id} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, paddingHorizontal: 12 }}>
                <Logo t={t} size={42} round />
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}>
                    <Amount t={t} size={18} />
                    {!!originalText(t) && (
                      <Txt muted size={11}>
                        {originalText(t)}
                      </Txt>
                    )}
                  </View>
                  <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
                    <Txt muted size={13} numberOfLines={1} style={{ flexShrink: 1 }}>
                      {t.label}
                    </Txt>
                    <Flag t={t} />
                  </View>
                </View>
                {internal(t) ? <Ionicons name="swap-horizontal" size={18} color={colors.muted} /> : <MiniCard t={t} />}
              </View>
            ))}
          </Group>
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- 5 · Detail card

function Tag({ icon, label }: { icon?: any; label: string }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 3,
        borderWidth: 1,
        borderColor: colors.line,
        borderRadius: RADIUS.chip,
        paddingHorizontal: 5,
        paddingVertical: 1,
      }}
    >
      {icon && <Ionicons name={icon} size={10} color={colors.muted} />}
      <Txt muted size={10}>
        {label}
      </Txt>
    </View>
  );
}

function tagsOf(t: SampleTransaction) {
  const tags: { icon?: any; label: string }[] = [];
  if (t.trip) tags.push({ icon: "airplane-outline", label: t.trip.name });
  if (t.split) tags.push({ icon: "cut-outline", label: `Split ${t.split.part}/${t.split.of}` });
  if (t.linkage?.type === "internal") tags.push({ icon: "swap-horizontal", label: linkText(t)! });
  if (t.linkage?.type === "reimbursed") tags.push({ icon: "link-outline", label: linkText(t)! });
  if (t.linkage?.type === "reimbursement") tags.push({ icon: "receipt-outline", label: linkText(t)! });
  if (t.reimbursable) tags.push({ label: "Reimbursable" });
  return tags;
}

function DetailCards() {
  const { colors, isDark } = useTheme();
  return (
    <View style={{ gap: 16 }}>
      {sampleDays().map((day) => (
        <View key={day.date} style={{ gap: 8 }}>
          <Txt bold size={12} style={{ paddingHorizontal: 4 }}>
            {fmtDate(day.date, false)}
          </Txt>
          {day.rows.map((t) => (
            <View
              key={t.id}
              style={{ borderRadius: RADIUS.card, borderWidth: 1, backgroundColor: colors.card, ...cardDepth(colors, isDark) }}
            >
              <View style={{ flexDirection: "row", gap: 10, padding: 12, paddingBottom: 9 }}>
                <Logo t={t} size={38} />
                <View style={{ flex: 1, gap: 1 }}>
                  <View style={{ flexDirection: "row", gap: 10, alignItems: "baseline" }}>
                    <Txt bold numberOfLines={1} style={{ flex: 1 }}>
                      {t.label}
                    </Txt>
                    <Amount t={t} size={16} />
                  </View>
                  <View style={{ flexDirection: "row", gap: 10 }}>
                    <Txt muted size={10} numberOfLines={1} style={{ flex: 1, fontFamily: "DMMono_400Regular" }}>
                      {t.description}
                    </Txt>
                    {sampleFlag(t) ? (
                      <Flag t={t} />
                    ) : originalText(t) ? (
                      <Txt muted size={11}>
                        {originalText(t)}
                      </Txt>
                    ) : null}
                  </View>
                </View>
              </View>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 6,
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  borderTopWidth: 1,
                  borderColor: colors.line,
                }}
              >
                <Dot color={t.category.color} size={7} />
                <Txt muted size={11}>
                  {t.category.name}
                </Txt>
                <Dot color={t.account.color} size={7} />
                <Txt muted size={11} numberOfLines={1} style={{ flexShrink: 1 }}>
                  {[t.account.name, cardText(t)].filter(Boolean).join(" ")}
                </Txt>
                {tagsOf(t).map((tag) => (
                  <Tag key={tag.label} {...tag} />
                ))}
              </View>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- gallery

const NAMES = ["Today", "Quiet", "Ledger", "Daybook", "Bank app", "Detail card"];
const STYLES = [Today, Quiet, Ledger, Daybook, BankApp, DetailCards];

export function TransactionStylesGallery({ style, dark }: { style: number; dark: boolean }) {
  const { colors, setMode } = useTheme();
  useEffect(() => setMode(dark ? "dark" : "light"), [dark]);
  const Style = STYLES[style] ?? Quiet;
  return (
    <View nativeID="mock" style={{ backgroundColor: colors.bg, padding: 16, paddingTop: 12, width: 390 }}>
      <Txt muted size={11} style={{ marginBottom: 4 }}>
        Mockup {style} · {NAMES[style] ?? NAMES[1]} · sample data
      </Txt>
      <Style />
    </View>
  );
}

