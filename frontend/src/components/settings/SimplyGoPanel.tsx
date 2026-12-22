"use client";
import { useTimeZone } from "@/components/providers/TimeZoneProvider";

import { useEffect, useRef, useState } from "react";
import { Bus, RefreshCw } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { ConnectionCard, DetailBlock, field, muted } from "@/components/settings/ConnectionCard";
import { Button } from "@/components/ui/Button";
import { getAccounts } from "@/app/actions/accounts";
import {
  applySimplyGoBusMrtToPast,
  checkSimplyGoNow,
  getSimplyGoBusMrtPast,
  getSimplyGoJourneys,
  getSimplyGoStatus,
  linkSimplyGoCard,
  resendSimplyGoCode,
  setSimplyGoBusMrt,
  setSimplyGoEnabled,
  setSimplyGoStopped,
  signInSimplyGo,
  signOutSimplyGo,
  submitSimplyGoCode,
} from "@/app/actions/simplygo";
import { cardDisplay, type Account } from "@/lib/accountTypes";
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
} from "@/lib/simplygo";
import { simplyGoCardsText, simplyGoNeedsSignIn, simplyGoSummary, type ConnectionAction } from "@/lib/connections";
import { cn } from "@/lib/utils";

/** A card's choice in the picker: a Fortuna card, an account alone, a new account, or not tracked. */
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
 * Settings › Connections › SimplyGo: the add-on that reads the user's
 * SimplyGo journey history, as one card. The status, last and next check,
 * Check now, Pause (the kill switch) and Turn off; sign-in and the one-time
 * code only when they're needed; the BUS/MRT question until it's answered;
 * card links, the BUS/MRT setting, recent journeys, the account and the
 * terms-of-use warning behind "Show details".
 */
export function SimplyGoPanel() {
  const zone = useTimeZone();
  const [status, setStatus] = useState<SimplyGoStatus | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [journeys, setJourneys] = useState<SimplyGoJourney[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [account, setAccount] = useState("");
  const [accountInvalid, setAccountInvalid] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [past, setPast] = useState<{ from: string | null; count: number } | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const cardsRef = useRef<HTMLDivElement>(null);

  const refresh = async () => {
    const [next, list, recent] = await Promise.all([getSimplyGoStatus(), getAccounts(), getSimplyGoJourneys(3)]);
    if (next.error) throw new Error(next.error);
    setStatus(next.data!);
    setAccounts(list);
    setJourneys(recent.data?.journeys ?? []);
    if (next.data!.email) setAccount((value) => value || next.data!.email!);
  };
  useEffect(() => {
    void refresh().catch((error) => setMessage((error as Error).message));
  }, []);
  // The code's time left counts down while a code is waited for.
  const [clock, setClock] = useState(() => Date.now());
  const waitingForCode = status?.state === "otp";
  useEffect(() => {
    if (!waitingForCode) return;
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [waitingForCode]);

  const act = async <T,>(key: string, work: () => Promise<SimplyGoResult<T>>, done?: string | ((data: T) => string | void)) => {
    if (busy) return;
    setBusy(key);
    setMessage("");
    try {
      const result = await work();
      if (result.error) {
        setMessage(result.error);
        await refresh();
        return;
      }
      await refresh();
      const words = typeof done === "function" ? done(result.data as T) : done;
      if (words) setMessage(words);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!status)
    return (
      <Card>
        <CardContent className={cn("py-6 text-sm", muted)}>{message || "Loading…"}</CardContent>
      </Card>
    );

  const summary = simplyGoSummary(status, zone);
  const signIn = simplyGoNeedsSignIn(status);
  const answerBusMrt = (internal: boolean) =>
    act("busmrt", () => setSimplyGoBusMrt(internal), (data) => {
      if (data.past?.count) setPast(data.past);
      return internal ? "BUS/MRT charges from linked cards are Internal from now on." : "BUS/MRT charges stay as they are.";
    });
  const askPast = () =>
    act("busmrt-past", getSimplyGoBusMrtPast, (data) => {
      setPast(data);
      return data.count ? "" : "No past BUS/MRT charges to change.";
    });
  const check = () =>
    act("check", checkSimplyGoNow, (data) => (data.result.status === "ok" ? "Checked" : data.result.error));
  const onProblem: Partial<Record<ConnectionAction, () => void>> = {
    turn_on: () => void act("enabled", () => setSimplyGoEnabled(true)),
    resume: () => void act("stop", () => setSimplyGoStopped(false)),
    check: () => void check(),
    link_cards: () => {
      setDetailsOpen(true);
      setTimeout(() => cardsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
    },
  };
  const action = summary.problem?.action;
  const busMrtText = status.busMrt.internal
    ? status.busMrt.accounts.length
      ? `Internal on ${status.busMrt.accounts.map((account) => account.name).join(", ")}`
      : "Internal once a bank card is linked"
    : "Counted as they are";

  return (
    <ConnectionCard
      icon={<Bus className="h-6 w-6" />}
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
      message={message}
      detailsOpen={detailsOpen}
      onDetailsOpen={setDetailsOpen}
      actions={
        status.state === "disabled" ? null : status.enabled ? (
          <>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw className="h-4 w-4" />}
              isLoading={busy === "check"}
              disabled={Boolean(busy) || !status.signedIn || status.stopped || status.state === "otp"}
              onClick={() => void check()}
            >
              Check now
            </Button>
            <Button
              variant="secondary"
              size="sm"
              isLoading={busy === "stop"}
              disabled={Boolean(busy)}
              onClick={() => void act("stop", () => setSimplyGoStopped(!status.stopped))}
            >
              {status.stopped ? "Resume" : "Pause"}
            </Button>
            <Button variant="ghost" size="sm" isLoading={busy === "enabled"} disabled={Boolean(busy)} onClick={() => void act("enabled", () => setSimplyGoEnabled(false))}>
              Turn off
            </Button>
          </>
        ) : (
          <Button size="sm" isLoading={busy === "enabled"} disabled={Boolean(busy)} onClick={() => void act("enabled", () => setSimplyGoEnabled(true))}>
            Turn on
          </Button>
        )
      }
      details={
        status.enabled ? (
          <>
            {status.cards.length ? (
              <div ref={cardsRef} className="scroll-mt-24">
                <DetailBlock
                  title="Cards"
                  hint={`Each journey is booked to the card it was tapped with. Choose the Fortuna card or account for each, make a new one, or don't track it. An EZ-Link card is a wallet: its journeys are spending and its top-ups are transfers in.${status.journeys.waitingLegs ? ` ${status.journeys.waitingLegs} legs are waiting for a card to be chosen.` : ""}`}
                >
                  <ul className="divide-y divide-stroke text-sm dark:divide-dark-3">
                    {status.cards.map((card) => {
                      const choice = choices[card.id] ?? choiceOf(card);
                      const saved = choiceOf(card) === choice && (card.link || card.excluded);
                      return (
                        <li key={card.id} className="flex flex-col gap-2 py-3">
                          <div className="min-w-0">
                            <span className="block font-medium text-dark dark:text-white">
                              {card.label}
                              {card.maskedPan ? <span className={cn("ml-2 font-normal", muted)}>{card.maskedPan}</span> : null}
                            </span>
                            <span className={muted}>
                              {card.excluded
                                ? "Not tracked"
                                : card.link
                                  ? `Booked to ${card.link.cardLabel ?? card.link.accountName}`
                                  : card.suggestion
                                    ? `Not linked yet. Looks like ${card.suggestion.label}.`
                                    : "Not linked yet"}
                              {card.present ? "" : " · no longer on your SimplyGo account"}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              aria-label={`Where ${card.label} is booked`}
                              value={choice}
                              onChange={(event) => setChoices((value) => ({ ...value, [card.id]: event.target.value }))}
                              className="min-w-0 flex-1 rounded-lg border border-stroke bg-transparent px-3 py-2 text-sm dark:border-stroke-dark"
                            >
                              <option value="">Choose…</option>
                              {accounts.map((account) => (
                                <optgroup key={account.id} label={account.name}>
                                  {account.cards.map((item) => (
                                    <option key={item.id} value={`card:${item.id}`}>
                                      {cardDisplay(item)}
                                    </option>
                                  ))}
                                  <option value={`account:${account.id}`}>{account.name} (the account)</option>
                                </optgroup>
                              ))}
                              <option value="create">{card.wallet ? "New EZ-Link wallet account" : "New account for this card"}</option>
                              <option value="exclude">Don&apos;t track this card</option>
                            </select>
                            {saved ? (
                              <span className={cn("px-2 text-xs", muted)}>Saved</span>
                            ) : (
                              <Button
                                size="sm"
                                isLoading={busy === `link:${card.id}`}
                                disabled={Boolean(busy) || !linkOf(choice)}
                                onClick={() =>
                                  void act(`link:${card.id}`, () => linkSimplyGoCard(card.id, linkOf(choice)!), (data) => {
                                    setChoices((value) => {
                                      const { [card.id]: _drop, ...rest } = value;
                                      return rest;
                                    });
                                    return data.written.written ? `${data.written.written} journeys written` : "Saved";
                                  })
                                }
                              >
                                Save
                              </Button>
                            )}
                            {card.link ? (
                              <Button variant="ghost" size="sm" disabled={Boolean(busy)} onClick={() => void act(`unlink:${card.id}`, () => linkSimplyGoCard(card.id, { action: "unlink" }))}>
                                Unlink
                              </Button>
                            ) : null}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </DetailBlock>
              </div>
            ) : null}

            {status.busMrt.prompted ? (
              <DetailBlock title="BUS/MRT charges" hint={BUS_MRT_EXPLAINER}>
                <p className="text-sm text-dark dark:text-white">{busMrtText}.</p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" isLoading={busy === "busmrt"} disabled={Boolean(busy)} onClick={() => void answerBusMrt(!status.busMrt.internal)}>
                    {status.busMrt.internal ? "Stop marking them Internal" : "Mark them Internal"}
                  </Button>
                  {status.busMrt.internal && !past ? (
                    <Button variant="ghost" size="sm" isLoading={busy === "busmrt-past"} disabled={Boolean(busy)} onClick={() => void askPast()}>
                      Past charges…
                    </Button>
                  ) : null}
                </div>
                {past && past.count ? (
                  <PastCharges past={past} busy={busy} onApply={() => void act("apply-past", applySimplyGoBusMrtToPast, (data) => {
                    setPast(null);
                    return `${data.updated} marked Internal`;
                  })} onLeave={() => setPast(null)} />
                ) : null}
              </DetailBlock>
            ) : null}

            <DetailBlock title="Recent journeys" hint={`The last 3 days, ${status.journeys.last14Days} in the last 14.`}>
              {journeys.length ? (
                <ul className="divide-y divide-stroke text-sm dark:divide-dark-3">
                  {journeys.map((journey) => (
                    <li key={journey.id} className="flex flex-wrap justify-between gap-2 py-2">
                      <span className="min-w-0">
                        <span className="block text-dark dark:text-white">{journey.label || journey.description}</span>
                        <span className={muted}>
                          {journey.date}
                          {journey.time ? ` ${journey.time}` : ""} · {journey.account?.name ?? "no account"}
                          {journey.legs.length > 1 ? ` · ${journey.legs.length} legs` : ""}
                          {journey.category ? ` · ${journey.category}` : ""}
                          {journey.writtenBy === "twee" ? " · from twee" : ""}
                        </span>
                      </span>
                      <span className="text-dark dark:text-white">{journey.amount < 0 ? `−${(-journey.amount).toFixed(2)}` : `+${journey.amount.toFixed(2)}`}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={cn("text-sm", muted)}>None in the last 3 days.</p>
              )}
            </DetailBlock>

            <DetailBlock title="Account">
              <dl className="grid grid-cols-[7.5rem_1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className={muted}>Signed in as</dt>
                <dd className="break-all text-dark dark:text-white">{status.account ?? "Not signed in"}</dd>
                <dt className={muted}>Schedule</dt>
                <dd className="text-dark dark:text-white">{status.schedule}</dd>
                {sgRunText(status.lastRun) ? (
                  <>
                    <dt className={muted}>Last read</dt>
                    <dd className="text-dark dark:text-white">{sgRunText(status.lastRun)}</dd>
                  </>
                ) : null}
                <dt className={muted}>Last error</dt>
                <dd className="text-dark dark:text-white">
                  {status.lastError ? (
                    <>
                      {status.lastError.message} <span className={muted}>({sgWhen(status.lastError.at, zone)})</span>
                      {status.lastError.said ? <span className={cn("block", muted)}>SimplyGo said: {status.lastError.said}</span> : null}
                      {status.lastError.shape ? <code className={cn("block break-all text-xs", muted)}>{status.lastError.shape}</code> : null}
                    </>
                  ) : (
                    "None"
                  )}
                </dd>
              </dl>
              {status.signedIn ? (
                <div>
                  <Button variant="ghost" size="sm" isLoading={busy === "signout"} disabled={Boolean(busy)} onClick={() => void act("signout", signOutSimplyGo, "Signed out")}>
                    Sign out of SimplyGo
                  </Button>
                </div>
              ) : null}
            </DetailBlock>

            <DetailBlock title="Terms of use">
              <p className="text-sm text-dark dark:text-white">{status.risk}</p>
            </DetailBlock>
          </>
        ) : null
      }
    >
      {!status.enabled && status.state !== "disabled" ? (
        <p className="rounded-lg border border-stroke p-3 text-sm text-dark dark:border-stroke-dark dark:text-white">{status.risk}</p>
      ) : null}

      {status.enabled && !status.busMrt.prompted ? (
        <div className="space-y-2 rounded-lg border border-stroke p-3 text-sm dark:border-stroke-dark">
          <p className="font-medium text-dark dark:text-white">{BUS_MRT_QUESTION}</p>
          <p className={muted}>{BUS_MRT_EXPLAINER}</p>
          <div className="flex gap-2">
            <Button size="sm" isLoading={busy === "busmrt"} disabled={Boolean(busy)} onClick={() => void answerBusMrt(true)}>
              Yes, mark them Internal
            </Button>
            <Button variant="secondary" size="sm" disabled={Boolean(busy)} onClick={() => void answerBusMrt(false)}>
              No
            </Button>
          </div>
        </div>
      ) : null}

      {status.enabled && !detailsOpen && past && past.count ? (
        <PastCharges past={past} busy={busy} onApply={() => void act("apply-past", applySimplyGoBusMrtToPast, (data) => {
          setPast(null);
          return `${data.updated} marked Internal`;
        })} onLeave={() => setPast(null)} />
      ) : null}

      {status.enabled && status.state === "otp" && status.otp ? (
        <form
          className="space-y-2 rounded-lg border border-stroke p-3 text-sm dark:border-stroke-dark"
          onSubmit={(event) => {
            event.preventDefault();
            void act("code", () => submitSimplyGoCode(code), "Signed in").then(() => setCode(""));
          }}
        >
          <label className="block">
            One-time code
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="123456"
              className={field}
            />
          </label>
          <p className={muted}>
            {sgCodeTimeLeft(status.otp.until, clock)} {sgNewestCode(status.signInBy)} {status.otp.triesLeft} {status.otp.triesLeft === 1 ? "try" : "tries"} left.
          </p>
          <div className="flex gap-2">
            <Button type="submit" size="sm" isLoading={busy === "code"} disabled={Boolean(busy) || !code.trim()}>
              Sign in
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={Boolean(busy)} onClick={() => void act("resend", resendSimplyGoCode, sgCodeSent(status.signInBy))}>
              Send another code
            </Button>
          </div>
        </form>
      ) : signIn ? (
        <form
          className="space-y-2 rounded-lg border border-stroke p-3 text-sm dark:border-stroke-dark"
          onSubmit={(event) => {
            event.preventDefault();
            if (!sgSignInBy(account)) return setAccountInvalid(true);
            void act("signin", () => signInSimplyGo(account, password)).then(() => setPassword(""));
          }}
        >
          <label className="block">
            {SG_ACCOUNT_LABEL}
            <input
              type="text"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={account}
              onChange={(event) => {
                setAccount(event.target.value);
                setAccountInvalid(false);
              }}
              aria-invalid={accountInvalid}
              aria-describedby={accountInvalid ? "simplygo-account-error" : undefined}
              className={field}
            />
          </label>
          {accountInvalid ? (
            <p id="simplygo-account-error" role="alert" className="text-red">
              {SG_ACCOUNT_INVALID}
            </p>
          ) : null}
          <label className="block">
            Password
            <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className={field} />
          </label>
          <p className={muted}>{SG_SIGN_IN_HINT}</p>
          <Button type="submit" size="sm" isLoading={busy === "signin"} disabled={Boolean(busy) || !account.trim() || !password}>
            Sign in
          </Button>
        </form>
      ) : null}
    </ConnectionCard>
  );
}

/** The optional pass over past BUS/MRT charges after the setting is switched on. */
function PastCharges({
  past,
  busy,
  onApply,
  onLeave,
}: {
  past: { from: string | null; count: number };
  busy: string | null;
  onApply: () => void;
  onLeave: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-stroke p-3 text-sm dark:border-stroke-dark">
      <span className="text-dark dark:text-white">
        {past.count} BUS/MRT {past.count === 1 ? "charge" : "charges"} on linked cards since {past.from} {past.count === 1 ? "isn't" : "aren't"} Internal
        yet. Mark {past.count === 1 ? "it" : "them"} Internal too?
      </span>
      <Button size="sm" isLoading={busy === "apply-past"} disabled={Boolean(busy)} onClick={onApply}>
        Mark Internal
      </Button>
      <Button variant="ghost" size="sm" disabled={Boolean(busy)} onClick={onLeave}>
        Leave them
      </Button>
    </div>
  );
}
