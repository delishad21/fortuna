import React, { useCallback, useEffect, useState } from "react";
import { RefreshControl, View } from "react-native";
import { useApi } from "./api";
import { Banner, Button, Card, Choice, Group, Heading, Input, KeyValue, ListItem, notice, Screen, Section, State, toast, Txt } from "./ui";
import {
  BUS_MRT_EXPLAINER,
  BUS_MRT_QUESTION,
  PAUSE_FIX,
  STATE_LABEL,
  sgRunText,
  sgWhen,
  type SimplyGoCardRow,
  type SimplyGoJourney,
  type SimplyGoLink,
  type SimplyGoResult,
  type SimplyGoStatus,
} from "../../frontend/shared/simplygo";
import { cardDisplay, type Account } from "../../frontend/shared/accountTypes";

const choiceOf = (card: SimplyGoCardRow) =>
  card.excluded
    ? "exclude"
    : card.link?.cardId
      ? `card:${card.link.cardId}`
      : card.link
        ? `account:${card.link.accountId}`
        : card.suggestion
          ? `card:${card.suggestion.cardId}`
          : "";

function linkOf(choice: string): SimplyGoLink | null {
  if (choice === "exclude") return { action: "exclude" };
  if (choice === "create") return { action: "create" };
  if (choice.startsWith("card:")) return { action: "link", cardId: choice.slice(5) };
  if (choice.startsWith("account:")) return { action: "link_account", accountId: choice.slice(8) };
  return null;
}

/**
 * Settings › SimplyGo, as on the web: the add-on switch and the risk, sign-in
 * with the emailed code, the state with Check now and the kill switch, the
 * cards and what each is booked to, the BUS/MRT question, recent journeys.
 */
export function SimplyGoScreen() {
  const { call } = useApi();
  const [status, setStatus] = useState<SimplyGoStatus | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [journeys, setJourneys] = useState<SimplyGoJourney[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [past, setPast] = useState<{ from: string | null; count: number } | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [next, list, recent] = await Promise.all([
        call("getSimplyGoStatus") as Promise<SimplyGoResult<SimplyGoStatus>>,
        call("getAccounts") as Promise<Account[]>,
        call("getSimplyGoJourneys", 3) as Promise<SimplyGoResult<{ journeys: SimplyGoJourney[] }>>,
      ]);
      if (next.error) throw new Error(next.error);
      setStatus(next.data!);
      setAccounts(list ?? []);
      setJourneys(recent.data?.journeys ?? []);
      if (next.data!.email) setEmail((value) => value || next.data!.email!);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [call]);
  useEffect(() => {
    void reload();
  }, [reload]);

  const act = async <T,>(key: string, operation: string, args: unknown[], done?: string | ((data: T) => string | void)) => {
    if (busy) return;
    setBusy(key);
    try {
      const result = (await call(operation, ...args)) as SimplyGoResult<T>;
      if (result?.error) notice(new Error(result.error));
      else {
        const words = typeof done === "function" ? done(result.data as T) : done;
        if (words) toast(words);
      }
      await reload();
    } catch (e) {
      notice(e);
    } finally {
      setBusy(null);
    }
  };

  if (!status) return <Screen><State loading={loading} error={error} reload={reload} /></Screen>;

  const answerBusMrt = (internal: boolean) =>
    act<{ past: { from: string | null; count: number } | null }>("busmrt", "setSimplyGoBusMrt", [internal], (data) => {
      if (data.past?.count) setPast(data.past);
      return internal ? "BUS/MRT on linked cards is Internal" : "Saved";
    });

  const options = [
    ...accounts.flatMap((account) => [
      ...account.cards.map((card) => ({ label: `${account.name} · ${cardDisplay(card)}`, value: `card:${card.id}` })),
      { label: `${account.name} (the account)`, value: `account:${account.id}` },
    ]),
    { label: "New account for this card", value: "create" },
    { label: "Don't track this card", value: "exclude" },
  ];

  return (
    <Screen refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}>
      <Heading title="SimplyGo" subtitle="Reads your journeys from your SimplyGo account: one entry per journey, booked to the card you tapped." />
      <Banner tone="amber" message={status.risk} />
      <Card>
        <KeyValue label="Add-on" value={status.enabled ? "On" : "Off"} />
        <Button
          title={status.enabled ? "Turn off" : "Turn on"}
          secondary={status.enabled}
          compact
          loading={busy === "enabled"}
          disabled={Boolean(busy) || status.state === "disabled"}
          onPress={() => void act("enabled", "setSimplyGoEnabled", [!status.enabled])}
        />
      </Card>

      {status.enabled && !status.busMrt.prompted ? (
        <Card>
          <Txt bold>{BUS_MRT_QUESTION}</Txt>
          <Txt muted size={13}>{BUS_MRT_EXPLAINER}</Txt>
          <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
            <Button title="Yes, mark them Internal" compact loading={busy === "busmrt"} disabled={Boolean(busy)} onPress={() => void answerBusMrt(true)} />
            <Button title="No" secondary compact disabled={Boolean(busy)} onPress={() => void answerBusMrt(false)} />
          </View>
        </Card>
      ) : null}

      {status.enabled ? (
        <Section title="Account">
          <Card>
            <KeyValue label="State" value={status.running ? "Checking now" : STATE_LABEL[status.state]} />
            {status.pause ? <Txt muted size={13}>{`${status.pause.message} Until ${sgWhen(status.pause.until)}. ${PAUSE_FIX[status.pause.reason]}`}</Txt> : null}
            <KeyValue label="Signed in as" value={status.email ?? "Not signed in"} />
            <KeyValue label="Last check" value={sgWhen(status.lastCheckAt)} />
            {sgRunText(status.lastRun) ? <Txt muted size={13}>{sgRunText(status.lastRun)}</Txt> : null}
            <KeyValue label="Next check" value={status.nextCheckAt ? sgWhen(status.nextCheckAt) : "—"} />
            <Txt muted size={13}>{status.schedule}</Txt>
            {status.lastError ? (
              <Txt size={13} tone="red">
                {`${status.lastError.message}${status.lastError.said ? ` SimplyGo said: ${status.lastError.said}` : ""}`}
              </Txt>
            ) : null}
            <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
              <Button
                title="Check now"
                secondary
                compact
                loading={busy === "check"}
                disabled={Boolean(busy) || !status.signedIn || status.stopped || status.state === "otp"}
                onPress={() =>
                  void act<{ result: { status: string; error?: string } }>("check", "checkSimplyGoNow", [], (data) =>
                    data.result.status === "ok" ? "Checked" : data.result.error,
                  )
                }
              />
              <Button
                title={status.stopped ? "Resume" : "Stop now"}
                danger={!status.stopped}
                compact
                loading={busy === "stop"}
                disabled={Boolean(busy)}
                onPress={() => void act("stop", "setSimplyGoStopped", [!status.stopped])}
              />
            </View>
          </Card>

          {status.state === "otp" && status.otp ? (
            <Card>
              <Input label="One-time code" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" placeholder="123456" />
              <Txt muted size={13}>{`SimplyGo emailed a code to ${status.email}. Enter it by ${sgWhen(status.otp.until)}; ${status.otp.triesLeft} left.`}</Txt>
              <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
                <Button
                  title="Sign in"
                  compact
                  loading={busy === "code"}
                  disabled={Boolean(busy) || !code.trim()}
                  onPress={() => void act("code", "submitSimplyGoCode", [code], "Signed in").then(() => setCode(""))}
                />
                <Button title="Send another code" ghost compact disabled={Boolean(busy)} onPress={() => void act("resend", "resendSimplyGoCode", [], "Sent another code")} />
              </View>
            </Card>
          ) : !status.signedIn || status.state === "signed_out" ? (
            <Card>
              <Input label="SimplyGo email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
              <Input label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" />
              <Txt muted size={13}>Kept encrypted in Fortuna. On a new device SimplyGo emails a one-time code to enter next.</Txt>
              <Button
                title="Sign in"
                compact
                loading={busy === "signin"}
                disabled={Boolean(busy) || !email.trim() || !password}
                onPress={() => void act("signin", "signInSimplyGo", [email, password]).then(() => setPassword(""))}
              />
            </Card>
          ) : (
            <Button title="Sign out" ghost compact disabled={Boolean(busy)} onPress={() => void act("signout", "signOutSimplyGo", [], "Signed out")} />
          )}
        </Section>
      ) : null}

      {status.enabled && status.cards.length ? (
        <Section
          title="Cards"
          hint={`Each journey is booked to the card it was tapped with. An EZ-Link card is a wallet: journeys are spending, top-ups transfers in.${status.journeys.waitingLegs ? ` ${status.journeys.waitingLegs} legs wait for a card to be chosen.` : ""}`}
        >
          {status.cards.map((card) => {
            const choice = choices[card.id] ?? choiceOf(card);
            const saved = choiceOf(card) === choice && Boolean(card.link || card.excluded);
            return (
              <Card key={card.id}>
                <Txt bold>{card.label}</Txt>
                <Txt muted size={13}>
                  {card.excluded
                    ? "Not tracked"
                    : card.link
                      ? `Booked to ${card.link.cardLabel ?? card.link.accountName}`
                      : card.suggestion
                        ? `Not linked yet. Looks like ${card.suggestion.label}.`
                        : "Not linked yet"}
                </Txt>
                <Choice label="Booked to" value={choice} options={options} onChange={(value) => setChoices((current) => ({ ...current, [card.id]: value }))} />
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Button
                    title={saved ? "Saved" : "Save"}
                    compact
                    secondary={saved}
                    loading={busy === `link:${card.id}`}
                    disabled={Boolean(busy) || !linkOf(choice) || saved}
                    onPress={() =>
                      void act<{ written: Record<string, number> }>(`link:${card.id}`, "linkSimplyGoCard", [card.id, linkOf(choice)], (data) => {
                        setChoices(({ [card.id]: _drop, ...rest }) => rest);
                        return data.written.written ? `${data.written.written} journeys written` : "Saved";
                      })
                    }
                  />
                  {card.link ? (
                    <Button title="Unlink" ghost compact disabled={Boolean(busy)} onPress={() => void act(`unlink:${card.id}`, "linkSimplyGoCard", [card.id, { action: "unlink" }])} />
                  ) : null}
                </View>
              </Card>
            );
          })}
        </Section>
      ) : null}

      {status.enabled && status.busMrt.prompted ? (
        <Section title="BUS/MRT charges" hint={BUS_MRT_EXPLAINER}>
          <Card>
            <Txt>
              {status.busMrt.internal
                ? status.busMrt.accounts.length
                  ? `Internal on ${status.busMrt.accounts.map((account) => account.name).join(", ")}.`
                  : "Internal once a bank card is linked."
                : "Counted as they are."}
            </Txt>
            <View style={{ flexDirection: "row", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
              <Button
                title={status.busMrt.internal ? "Stop marking them Internal" : "Mark them Internal"}
                secondary
                compact
                loading={busy === "busmrt"}
                disabled={Boolean(busy)}
                onPress={() => void answerBusMrt(!status.busMrt.internal)}
              />
              {status.busMrt.internal && !past ? (
                <Button
                  title="Past charges…"
                  ghost
                  compact
                  disabled={Boolean(busy)}
                  onPress={() =>
                    void act<{ from: string | null; count: number }>("busmrt-past", "getSimplyGoBusMrtPast", [], (data) => {
                      setPast(data);
                      return data.count ? "" : "No past BUS/MRT charges to change";
                    })
                  }
                />
              ) : null}
            </View>
            {past && past.count ? (
              <View style={{ gap: 8, marginTop: 8 }}>
                <Txt>{`${past.count} BUS/MRT ${past.count === 1 ? "charge" : "charges"} on linked cards since ${past.from} ${past.count === 1 ? "isn't" : "aren't"} Internal yet. Mark ${past.count === 1 ? "it" : "them"} Internal too?`}</Txt>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Button
                    title="Mark Internal"
                    compact
                    loading={busy === "apply-past"}
                    disabled={Boolean(busy)}
                    onPress={() =>
                      void act<{ updated: number }>("apply-past", "applySimplyGoBusMrtToPast", [], (data) => {
                        setPast(null);
                        return `${data.updated} marked Internal`;
                      })
                    }
                  />
                  <Button title="Leave them" ghost compact disabled={Boolean(busy)} onPress={() => setPast(null)} />
                </View>
              </View>
            ) : null}
          </Card>
        </Section>
      ) : null}

      {status.enabled ? (
        <Section title="Recent journeys" hint={`The last 3 days, ${status.journeys.last14Days} in the last 14.`}>
          <Group>
            {journeys.map((journey) => (
              <ListItem
                key={journey.id}
                icon={journey.kind === "topup" ? "wallet-outline" : "bus-outline"}
                title={journey.label || journey.description}
                subtitle={`${journey.date}${journey.time ? ` ${journey.time}` : ""} · ${journey.account?.name ?? "no account"}${journey.legs.length > 1 ? ` · ${journey.legs.length} legs` : ""}${journey.writtenBy === "twee" ? " · from twee" : ""}`}
                value={journey.amount < 0 ? `−${(-journey.amount).toFixed(2)}` : `+${journey.amount.toFixed(2)}`}
              />
            ))}
            {!journeys.length ? <ListItem icon="bus-outline" title="None in the last 3 days" /> : null}
          </Group>
        </Section>
      ) : null}
    </Screen>
  );
}
