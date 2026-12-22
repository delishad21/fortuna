import React, { useCallback, useEffect, useState } from "react";
import { RefreshControl, View } from "react-native";
import { useApi } from "./api";
import { Button, Card, Choice, Group, Input, KeyValue, ListItem, notice, Screen, Section, State, toast, Txt } from "./ui";
import { ConnectionStatus } from "./connections";
import {
  BUS_MRT_EXPLAINER,
  BUS_MRT_QUESTION,
  SG_ACCOUNT_INVALID,
  SG_ACCOUNT_LABEL,
  SG_SIGN_IN_HINT,
  sgCodeSent,
  sgCodeTimeLeft,
  sgNewestCode,
  sgRunText,
  sgSignInBy,
  sgWhen,
  type SimplyGoCardRow,
  type SimplyGoJourney,
  type SimplyGoLink,
  type SimplyGoResult,
  type SimplyGoStatus,
} from "../../frontend/shared/simplygo";
import { cardDisplay, type Account } from "../../frontend/shared/accountTypes";
import { currentTimeZone } from "./timezone";
import { simplyGoCardsText, simplyGoNeedsSignIn, simplyGoSummary, type ConnectionAction } from "../../frontend/shared/connections";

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
 * Settings › Connections › SimplyGo, as on the web: the status, last and
 * next check, Check now, Pause (the kill switch) and Turn off; sign-in and
 * the one-time code only when they're needed; the BUS/MRT question until it's
 * answered; card links, the BUS/MRT setting, recent journeys, the account and
 * the terms-of-use warning behind "Show details".
 */
export function SimplyGoScreen() {
  const { call } = useApi();
  const [status, setStatus] = useState<SimplyGoStatus | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [journeys, setJourneys] = useState<SimplyGoJourney[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [account, setAccount] = useState("");
  const [accountInvalid, setAccountInvalid] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [past, setPast] = useState<{ from: string | null; count: number } | null>(null);
  const [details, setDetails] = useState(false);
  // The code's time left counts down while a code is waited for.
  const [clock, setClock] = useState(() => Date.now());
  const waitingForCode = status?.state === "otp";
  useEffect(() => {
    if (!waitingForCode) return;
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [waitingForCode]);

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
      if (next.data!.email) setAccount((value) => value || next.data!.email!);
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

  const summary = simplyGoSummary(status, currentTimeZone());
  const signIn = simplyGoNeedsSignIn(status);
  const answerBusMrt = (internal: boolean) =>
    act<{ past: { from: string | null; count: number } | null }>("busmrt", "setSimplyGoBusMrt", [internal], (data) => {
      if (data.past?.count) setPast(data.past);
      return internal ? "BUS/MRT on linked cards is Internal" : "Saved";
    });
  const check = () =>
    act<{ result: { status: string; error?: string } }>("check", "checkSimplyGoNow", [], (data) => (data.result.status === "ok" ? "Checked" : data.result.error));
  const onProblem: Partial<Record<ConnectionAction, () => void>> = {
    turn_on: () => void act("enabled", "setSimplyGoEnabled", [true]),
    resume: () => void act("stop", "setSimplyGoStopped", [false]),
    check: () => void check(),
    link_cards: () => setDetails(true),
  };
  const action = summary.problem?.action;
  const busMrtText = status.busMrt.internal
    ? status.busMrt.accounts.length
      ? `Internal on ${status.busMrt.accounts.map((account) => account.name).join(", ")}`
      : "Internal once a bank card is linked"
    : "Counted as they are";

  const options = [
    ...accounts.flatMap((account) => [
      ...account.cards.map((card) => ({ label: `${account.name} · ${cardDisplay(card)}`, value: `card:${card.id}` })),
      { label: `${account.name} (the account)`, value: `account:${account.id}` },
    ]),
    { label: "New account for this card", value: "create" },
    { label: "Don't track this card", value: "exclude" },
  ];

  const pastPrompt =
    past && past.count ? (
      <Card>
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
      </Card>
    ) : null;

  return (
    <Screen refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}>
      <ConnectionStatus
        icon="bus-outline"
        title="SimplyGo"
        summary={summary}
        rows={
          status.enabled
            ? [
                ...(status.cards.length ? ([["Cards", simplyGoCardsText(status)]] as Array<[string, string]>) : []),
                ...(status.busMrt.prompted ? ([["BUS/MRT", busMrtText]] as Array<[string, string]>) : []),
              ]
            : []
        }
        onProblem={action ? onProblem[action] : undefined}
        problemBusy={(action === "check" && busy === "check") || (action === "resume" && busy === "stop")}
      >
        {!status.enabled && status.state !== "disabled" ? <Txt size={13}>{status.risk}</Txt> : null}
        {status.state === "disabled" ? null : (
          <View style={{ flexDirection: "row", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            {status.enabled ? (
              <>
                <Button
                  title="Check now"
                  secondary
                  compact
                  loading={busy === "check"}
                  disabled={Boolean(busy) || !status.signedIn || status.stopped || status.state === "otp"}
                  onPress={() => void check()}
                />
                <Button
                  title={status.stopped ? "Resume" : "Pause"}
                  secondary
                  compact
                  loading={busy === "stop"}
                  disabled={Boolean(busy)}
                  onPress={() => void act("stop", "setSimplyGoStopped", [!status.stopped])}
                />
                <Button title="Turn off" ghost compact loading={busy === "enabled"} disabled={Boolean(busy)} onPress={() => void act("enabled", "setSimplyGoEnabled", [false])} />
              </>
            ) : (
              <Button title="Turn on" compact loading={busy === "enabled"} disabled={Boolean(busy)} onPress={() => void act("enabled", "setSimplyGoEnabled", [true])} />
            )}
          </View>
        )}
      </ConnectionStatus>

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

      {status.enabled && !details ? pastPrompt : null}

      {status.enabled && status.state === "otp" && status.otp ? (
        <Card>
          <Input label="One-time code" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" placeholder="123456" />
          <Txt muted size={13}>{`${sgCodeTimeLeft(status.otp.until, clock)} ${sgNewestCode(status.signInBy)} ${status.otp.triesLeft} ${status.otp.triesLeft === 1 ? "try" : "tries"} left.`}</Txt>
          <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
            <Button
              title="Sign in"
              compact
              loading={busy === "code"}
              disabled={Boolean(busy) || !code.trim()}
              onPress={() => void act("code", "submitSimplyGoCode", [code], "Signed in").then(() => setCode(""))}
            />
            <Button title="Send another code" ghost compact disabled={Boolean(busy)} onPress={() => void act("resend", "resendSimplyGoCode", [], sgCodeSent(status.signInBy))} />
          </View>
        </Card>
      ) : signIn ? (
        <Card>
          <Input
            label={SG_ACCOUNT_LABEL}
            value={account}
            onChangeText={(value: string) => {
              setAccount(value);
              setAccountInvalid(false);
            }}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username"
            textContentType="username"
            error={accountInvalid}
            hint={accountInvalid ? SG_ACCOUNT_INVALID : undefined}
          />
          <Input label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" />
          <Txt muted size={13}>{SG_SIGN_IN_HINT}</Txt>
          <Button
            title="Sign in"
            compact
            loading={busy === "signin"}
            disabled={Boolean(busy) || !account.trim() || !password}
            onPress={() => {
              if (!sgSignInBy(account)) return setAccountInvalid(true);
              void act("signin", "signInSimplyGo", [account, password]).then(() => setPassword(""));
            }}
          />
        </Card>
      ) : null}

      {status.enabled ? (
        <Button title={details ? "Hide details" : "Show details"} ghost compact icon={details ? "chevron-up" : "chevron-down"} onPress={() => setDetails((value) => !value)} />
      ) : null}

      {status.enabled && details && status.cards.length ? (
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
                  {card.present ? "" : " · no longer on your SimplyGo account"}
                </Txt>
                <Choice label="Booked to" value={choice} options={options} onChange={(value) => setChoices((current) => ({ ...current, [card.id]: value }))} />
                <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                  {saved ? (
                    <Txt muted size={13}>Saved</Txt>
                  ) : (
                    <Button
                      title="Save"
                      compact
                      loading={busy === `link:${card.id}`}
                      disabled={Boolean(busy) || !linkOf(choice)}
                      onPress={() =>
                        void act<{ written: Record<string, number> }>(`link:${card.id}`, "linkSimplyGoCard", [card.id, linkOf(choice)], (data) => {
                          setChoices(({ [card.id]: _drop, ...rest }) => rest);
                          return data.written.written ? `${data.written.written} journeys written` : "Saved";
                        })
                      }
                    />
                  )}
                  {card.link ? (
                    <Button title="Unlink" ghost compact disabled={Boolean(busy)} onPress={() => void act(`unlink:${card.id}`, "linkSimplyGoCard", [card.id, { action: "unlink" }])} />
                  ) : null}
                </View>
              </Card>
            );
          })}
        </Section>
      ) : null}

      {status.enabled && details && status.busMrt.prompted ? (
        <Section title="BUS/MRT charges" hint={BUS_MRT_EXPLAINER}>
          <Card>
            <Txt>{`${busMrtText}.`}</Txt>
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
          </Card>
          {pastPrompt}
        </Section>
      ) : null}

      {status.enabled && details ? (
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

      {status.enabled && details ? (
        <Section title="Account">
          <Card>
            <KeyValue label="Signed in as" value={status.account ?? "Not signed in"} />
            <Txt muted size={13}>{status.schedule}</Txt>
            {sgRunText(status.lastRun) ? <KeyValue label="Last read" value={sgRunText(status.lastRun)} /> : null}
            <KeyValue label="Last error" value={status.lastError ? sgWhen(status.lastError.at, currentTimeZone()) : "None"} />
            {status.lastError ? (
              <Txt size={13}>{`${status.lastError.message}${status.lastError.said ? ` SimplyGo said: ${status.lastError.said}` : ""}`}</Txt>
            ) : null}
            {status.signedIn ? (
              <Button title="Sign out of SimplyGo" ghost compact disabled={Boolean(busy)} onPress={() => void act("signout", "signOutSimplyGo", [], "Signed out")} />
            ) : null}
          </Card>
          <Card>
            <Txt bold>Terms of use</Txt>
            <Txt size={13}>{status.risk}</Txt>
          </Card>
        </Section>
      ) : null}
    </Screen>
  );
}
