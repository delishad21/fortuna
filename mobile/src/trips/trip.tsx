import React, { useState } from "react";
import { Pressable, RefreshControl, ScrollView, View } from "react-native";
import { useApi, useResource } from "../api";
import {
  ActionMenu,
  Card,
  confirm,
  Empty,
  fmtDate,
  Group,
  KeyValue,
  Banner,
  Button,
  Tabs,
  ListItem,
  money,
  Screen,
  Section,
  Segmented,
  Stat,
  StatGrid,
  State,
  styles,
  tap,
  toast,
  TransactionRow,
  Txt,
  useTheme,
} from "../ui";
import { AreaChart, Donut } from "../charts";
import { countNote, isViewer, RolePill, roleOf, TripCover, tripDates, ViewerBanner } from "./common";

function Action({ icon, label, onPress, primary }: any) {
  return <Button title={label} icon={icon} compact secondary={!primary} onPress={onPress} />;
}
export function WalletCard({ wallet, base, onPress }: any) {
  const { colors } = useTheme();
  return (
    <Card
      onPress={onPress}
      accessibilityLabel={wallet.name}
      style={{ width: 220, gap: 6, borderLeftWidth: 3, borderLeftColor: wallet.color || colors.purple }}
    >
      <View style={styles.between}>
        <Txt bold numberOfLines={1} style={{ flex: 1 }}>
          {wallet.name}
        </Txt>
        <Txt muted size={12}>
          {wallet.currency}
        </Txt>
      </View>
      {(wallet.balances || []).length === 0 && <Txt muted size={13}>No balance yet</Txt>}
      {(wallet.balances || []).map((b: any) => (
        <Txt key={b.currency} mono size={18} tone={b.amount < 0 ? "red" : undefined} numberOfLines={1} adjustsFontSizeToFit>
          {money(b.amount, b.currency)}
        </Txt>
      ))}
      {countNote(wallet) && (
        <Txt muted size={12} numberOfLines={2}>
          {countNote(wallet)}
        </Txt>
      )}
      {wallet.intrinsicBaseValue != null && wallet.currency !== base && (
        <Txt muted size={12}>
          ≈ {money(wallet.intrinsicBaseValue, base)}
        </Txt>
      )}
    </Card>
  );
}
export function TripScreen({ route, navigation }: any) {
  const { tripId } = route.params;
  const { call } = useApi();
  const [tab, setTab] = useState("Overview");
  const trip = useResource("getTrip", tripId);
  const analytics = useResource("getTripAnalytics", tripId);
  const wallets = useResource("getTripWalletSummaries", tripId);
  const recent = useResource("getTripEntries", tripId, { limit: 6 });
  const balances = useResource("getTripBalances", tripId);
  const fundings = useResource("getTripFundings", tripId);
  const t = trip.data;
  const a = analytics.data;
  const base = t?.baseCurrency || "SGD";
  const viewer = isViewer(t);
  const pendingReviews = (fundings.data || []).filter(
    (f: any) =>
      !f.bankTransactionId &&
      (f.metadata?.detachedBankTransaction ||
        (["imported_topup", "opening_balance"].includes(f.sourceType) &&
          ["pending", "unmatched", undefined].includes(f.metadata?.matchReviewStatus))),
  ).length;
  const reload = () =>
    Promise.all([trip.reload(), analytics.reload(), wallets.reload(), recent.reload(), balances.reload(), fundings.reload()]);
  const params = { tripId, trip: t };
  const people = balances.data?.people || [];
  const owedToMe = people.reduce((s: number, p: any) => s + Math.max(0, Number(p.netBase || 0)), 0);
  const iOwe = people.reduce((s: number, p: any) => s + Math.max(0, -Number(p.netBase || 0)), 0);
  return (
    <Screen refreshControl={<RefreshControl refreshing={trip.loading && !!t} onRefresh={() => void reload()} />}>
      <State {...trip} />
      {t && (
        <>
          <TripCover trip={t} height={190}>
            <View style={[styles.between, { alignItems: "flex-end" }]}>
              <View style={{ flex: 1, gap: 4 }}>
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <RolePill trip={t} />
                </View>
                <Txt style={{ fontFamily: "Montserrat_700Bold", fontSize: 26, lineHeight: 32, color: "#FFFFFF" }} numberOfLines={2}>
                  {t.name}
                </Txt>
                <Txt size={13} style={{ color: "#E6E2FF" }}>
                  {tripDates(t)} · {base}
                </Txt>
              </View>
              <ActionMenu
                title={t.name}
                actions={[
                  { label: "Trip details", icon: "create-outline", onPress: () => navigation.navigate("TripEditor", { trip: t }) },
                  { label: "Members & sharing", icon: "people-outline", onPress: () => navigation.navigate("Members", params) },
                  t.sharing && { label: "Shared overview", icon: "globe-outline", onPress: () => navigation.navigate("SharedOverview", params) },
                  { label: "Funding", icon: "wallet-outline", onPress: () => navigation.navigate("TripFundings", params) },
                  !viewer && {
                    label: `Funding review${pendingReviews ? ` (${pendingReviews})` : ""}`,
                    icon: "git-compare-outline",
                    onPress: () => navigation.navigate("FundingReview", params),
                  },
                  { label: "Wallets", icon: "card-outline", onPress: () => navigation.navigate("Wallets", params) },
                  { label: "People & IOUs", icon: "person-outline", onPress: () => navigation.navigate("People", params) },
                  !viewer && { label: "Import statement", icon: "cloud-upload-outline", onPress: () => navigation.navigate("TripImport", params) },
                  roleOf(t) === "owner" && {
                    label: "Delete trip",
                    icon: "trash-outline",
                    danger: true,
                    onPress: () =>
                      confirm("Delete this trip?", "This removes the trip and its wallets, entries and funding.", async () => {
                        await call("deleteTrip", tripId);
                        toast("Trip deleted");
                        navigation.goBack();
                      }, "Delete"),
                  },
                ]}
              />
            </View>
          </TripCover>
          <ViewerBanner trip={t} />
          {!viewer && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              <Action primary icon="add" label="Add entry" onPress={() => navigation.navigate("TripEntry", params)} />
              <Action icon="business-outline" label="From bank" onPress={() => navigation.navigate("BankPicker", { tripId, mode: "entries" })} />
              <Action icon="cloud-upload-outline" label="Import" onPress={() => navigation.navigate("TripImport", params)} />
              <Action icon="wallet-outline" label="Funding" onPress={() => navigation.navigate("TripFundings", params)} />
              <Action icon="people-outline" label="Members" onPress={() => navigation.navigate("Members", params)} />
            </ScrollView>
          )}
          {pendingReviews > 0 && !viewer && (
            <Banner
              tone="amber"
              icon="git-compare-outline"
              title={`${pendingReviews} funding ${pendingReviews === 1 ? "row needs" : "rows need"} a bank match`}
              action="Review funding"
              onAction={() => navigation.navigate("FundingReview", params)}
            />
          )}
          <Tabs values={["Overview", "Wallets", "People"]} value={tab} onChange={setTab} />
          {tab === "Overview" && (
            <>
              <State {...analytics} />
              {a && (
                <>
                  <StatGrid>
                    <Stat label="My share" value={money(a.totals.netTripCost, base)} />
                    <Stat tone="red" label="Gross spending" value={money(a.totals.totalSpent, base)} />
                    <Stat tone="green" label="Money back" value={money(a.totals.moneyBack ?? a.totals.totalReimbursed, base)} />
                    <Stat
                      tone="amber"
                      label="Carry-over out"
                      value={money(a.totals.carryOut || 0, base)}
                      onPress={() => navigation.navigate("TripFundings", params)}
                    />
                  </StatGrid>
                  <Txt muted size={13} style={{ paddingHorizontal: 4 }}>
                    {[
                      `${money(a.totals.totalInputs ?? 0, base)} in from the bank${a.totals.carryIn ? ` and ${money(a.totals.carryIn, base)} carried in` : ""}`,
                      a.totals.bankReturns ? `${money(a.totals.bankReturns, base)} back to the bank` : "",
                      a.totals.totalReimbursed ? `${money(a.totals.totalReimbursed, base)} reimbursed` : "",
                      a.totals.owed ? `${money(a.totals.owed, base)} still owed to you` : "",
                      a.totals.inWallets ? `My share includes ${money(a.totals.inWallets, base)} still in wallets` : "",
                    ].filter(Boolean).join(" · ")}
                  </Txt>
                  {a.totals.inputBreakdown?.length > 0 && (
                    <Section title="Inputs">
                      <Group>
                        {a.totals.inputBreakdown.map((input: any) => (
                          <ListItem
                            key={input.id}
                            title={input.label}
                            subtitle={`${input.kind} · ${money(input.amount, base)}`}
                            value={money(input.share, base)}
                            chevron={false}
                          />
                        ))}
                      </Group>
                      <Txt muted size={12} style={{ paddingHorizontal: 4 }}>
                        My share spread across the inputs in proportion, for display only.
                      </Txt>
                    </Section>
                  )}
                  {a.categoryBreakdown?.length > 0 && (
                    <Section title="Spending by category">
                      <Card>
                        <Donut
                          currency={base}
                          centerLabel="Spent"
                          limit={7}
                          data={a.categoryBreakdown.map((c: any, i: number) => ({
                            key: c.category?.id || `none-${i}`,
                            label: c.category?.name || "Uncategorized",
                            value: c.totalOut,
                            color: c.category?.color || "#94a3b8",
                          }))}
                        />
                      </Card>
                    </Section>
                  )}
                  {a.dailySeries?.length > 1 && (
                    <Section title="Day by day">
                      <Card>
                        <AreaChart
                          currency={base}
                          color="#F23030"
                          data={a.dailySeries.map((d: any) => ({
                            key: d.date,
                            label: fmtDate(d.date, false),
                            value: d.spending,
                          }))}
                        />
                      </Card>
                    </Section>
                  )}
                  <Section title="Highlights">
                    <Group>
                      {[
                        ["flights", "Flights", "airplane-outline"],
                        ["accommodations", "Accommodation", "bed-outline"],
                        ["attractions", "Attractions", "ticket-outline"],
                      ].map(([key, label, icon]) => (
                        <View key={key}>
                          <ListItem icon={icon} title={label} value={money(a.highlights[key], base)} />
                          {(a.highlightTransactions?.[key] || []).map((h: any) => (
                            <ListItem
                              key={h.id}
                              left={<View style={{ width: 36 }} />}
                              title={<Txt size={14}>{h.label || h.description}</Txt>}
                              subtitle={`${fmtDate(h.date, false)} · ${h.walletName}`}
                              value={money(h.localAmount, h.localCurrency)}
                            />
                          ))}
                        </View>
                      ))}
                    </Group>
                  </Section>
                </>
              )}
              <Section title="Recent activity" action="See all" onAction={() => navigation.navigate("TripEntries", params)}>
                <Card style={{ paddingVertical: 6, gap: 0 }}>
                  {recent.data?.items?.length === 0 && (
                    <Empty icon="receipt-outline" title="No entries yet" message="Add spending, import a statement or bring transactions in from your bank." />
                  )}
                  {(recent.data?.items || []).map((item: any) => (
                    <TransactionRow
                      key={item.id}
                      item={item}
                      baseCurrency={base}
                      onPress={() => navigation.navigate("TripEntry", { ...params, item })}
                    />
                  ))}
                </Card>
              </Section>
            </>
          )}
          {tab === "Wallets" && (
            <>
              <State {...wallets} />
              {wallets.data?.length === 0 && (
                <Card>
                  <Empty
                    icon="wallet-outline"
                    title="No wallets yet"
                    message="Wallets are created when you import a statement, add funding or carry money over from another trip."
                  />
                </Card>
              )}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                {(wallets.data || []).map((w: any) => (
                  <WalletCard key={w.id} wallet={w} base={base} onPress={() => navigation.navigate("Wallet", { ...params, walletId: w.id })} />
                ))}
              </ScrollView>
              <Group>
                <ListItem icon="card-outline" title="Manage wallets" subtitle="Rename, link accounts, merge and revalue" onPress={() => navigation.navigate("Wallets", params)} />
                <ListItem icon="wallet-outline" title="Funding" subtitle={`${fundings.data?.length || 0} funding rows`} onPress={() => navigation.navigate("TripFundings", params)} />
                {!viewer && (
                  <ListItem icon="return-up-forward-outline" title="Carry over from another trip" onPress={() => navigation.navigate("CarryOver", params)} />
                )}
              </Group>
            </>
          )}
          {tab === "People" && (
            <>
              <Card style={{ gap: 6 }}>
                <KeyValue label="Owed to you" mono tone="green" value={money(owedToMe, base)} />
                <KeyValue label="You owe" mono tone="red" value={money(iOwe, base)} />
                <Txt muted size={13}>
                  {people.length} {people.length === 1 ? "person" : "people"} on this trip
                </Txt>
              </Card>
              <Group>
                {people.map((p: any) => (
                  <ListItem
                    key={p.participantId}
                    icon="person-outline"
                    title={p.name}
                    subtitle={
                      p.netBase > 0.005
                        ? `Owes you ${money(p.netBase, base)}`
                        : p.netBase < -0.005
                          ? `You owe ${money(-p.netBase, base)}`
                          : p.items?.length
                            ? "Settled up"
                            : "Nothing owed"
                    }
                    valueTone={p.netBase < -0.005 ? "red" : "green"}
                    onPress={() => navigation.navigate("People", params)}
                  />
                ))}
                <ListItem icon="people-outline" title="People & IOUs" subtitle="Split spending, record who paid and settle up" onPress={() => navigation.navigate("People", params)} />
                <ListItem icon="share-social-outline" title="Members & sharing" subtitle={t.sharing ? `${t.sharing.memberCount} members` : "Share this trip with other Fortuna users"} onPress={() => navigation.navigate("Members", params)} />
                {t.sharing && <ListItem icon="globe-outline" title="Shared overview" subtitle="Who paid, who owes, settle up" onPress={() => navigation.navigate("SharedOverview", params)} />}
              </Group>
            </>
          )}
        </>
      )}
    </Screen>
  );
}
