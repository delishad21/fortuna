"use client";

import { useEffect, useState } from "react";
import { Bus, RefreshCw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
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
  PAUSE_FIX,
  STATE_LABEL,
  sgRunText,
  sgWhen,
  type SimplyGoCardRow,
  type SimplyGoJourney,
  type SimplyGoLink,
  type SimplyGoResult,
  type SimplyGoStatus,
} from "@/lib/simplygo";
import { cn } from "@/lib/utils";

const field = "mt-1 w-full rounded-lg border border-stroke bg-transparent px-3 py-2 text-sm dark:border-stroke-dark";
const muted = "text-dark-5 dark:text-dark-6";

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
 * Settings › SimplyGo: the add-on that reads the user's SimplyGo journey
 * history. The switch, sign-in and its emailed code, the state and its last
 * and next check, Check now and the kill switch, the cards and what each is
 * booked to, the BUS/MRT question, and the newest journeys.
 */
export function SimplyGoPanel() {
  const [status, setStatus] = useState<SimplyGoStatus | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [journeys, setJourneys] = useState<SimplyGoJourney[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [past, setPast] = useState<{ from: string | null; count: number } | null>(null);

  const refresh = async () => {
    const [next, list, recent] = await Promise.all([getSimplyGoStatus(), getAccounts(), getSimplyGoJourneys(3)]);
    if (next.error) throw new Error(next.error);
    setStatus(next.data!);
    setAccounts(list);
    setJourneys(recent.data?.journeys ?? []);
    if (next.data!.email) setEmail((value) => value || next.data!.email!);
  };
  useEffect(() => {
    void refresh().catch((error) => setMessage((error as Error).message));
  }, []);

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

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              <Bus className="h-6 w-6 shrink-0 text-primary" />
              <div className="min-w-0">
                <CardTitle>SimplyGo</CardTitle>
                <p className={cn("mt-1 text-sm", muted)}>
                  Reads your journeys from your SimplyGo account and adds one entry per journey to To review, booked to
                  the card you tapped. Optional, and off until you turn it on.
                </p>
              </div>
            </div>
            <Button
              variant={status.enabled ? "secondary" : "primary"}
              size="sm"
              isLoading={busy === "enabled"}
              disabled={Boolean(busy) || status.state === "disabled"}
              onClick={() => void act("enabled", () => setSimplyGoEnabled(!status.enabled))}
            >
              {status.enabled ? "Turn off" : "Turn on"}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <p className="rounded-lg border border-stroke p-3 text-dark dark:border-stroke-dark dark:text-white">{status.risk}</p>
          {status.state === "disabled" ? <p className={muted}>SimplyGo is switched off on this Fortuna server.</p> : null}
          {message ? (
            <p role="status" className={muted}>
              {message}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {status.enabled && !status.busMrt.prompted ? (
        <Card>
          <CardHeader>
            <CardTitle>{BUS_MRT_QUESTION}</CardTitle>
            <p className={cn("mt-1 text-sm", muted)}>{BUS_MRT_EXPLAINER}</p>
          </CardHeader>
          <CardContent className="flex gap-2">
            <Button size="sm" isLoading={busy === "busmrt"} disabled={Boolean(busy)} onClick={() => void answerBusMrt(true)}>
              Yes, mark them Internal
            </Button>
            <Button variant="secondary" size="sm" disabled={Boolean(busy)} onClick={() => void answerBusMrt(false)}>
              No
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {status.enabled ? (
        <Card>
          <CardHeader>
            <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
              <CardTitle>Account</CardTitle>
              <div className="flex shrink-0 gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<RefreshCw className="h-4 w-4" />}
                  isLoading={busy === "check"}
                  disabled={Boolean(busy) || !status.signedIn || status.stopped || status.state === "otp"}
                  onClick={() => void act("check", checkSimplyGoNow, (data) => (data.result.status === "ok" ? "Checked" : data.result.error))}
                >
                  Check now
                </Button>
                <Button
                  variant={status.stopped ? "primary" : "danger"}
                  size="sm"
                  isLoading={busy === "stop"}
                  disabled={Boolean(busy)}
                  onClick={() => void act("stop", () => setSimplyGoStopped(!status.stopped))}
                >
                  {status.stopped ? "Resume" : "Stop now"}
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[10rem_1fr]">
              <dt className={muted}>State</dt>
              <dd className="text-dark dark:text-white">
                {status.running ? "Checking now" : STATE_LABEL[status.state]}
                {status.pause ? (
                  <span className={cn("block", muted)}>
                    {status.pause.message} Until {sgWhen(status.pause.until)}. {PAUSE_FIX[status.pause.reason]}
                  </span>
                ) : null}
                {status.stopped ? <span className={cn("block", muted)}>Nothing is asked of SimplyGo until you resume.</span> : null}
              </dd>
              <dt className={muted}>Signed in as</dt>
              <dd className="text-dark dark:text-white">{status.email ?? "Not signed in"}</dd>
              <dt className={muted}>Last check</dt>
              <dd className="text-dark dark:text-white">
                {sgWhen(status.lastCheckAt)}
                {sgRunText(status.lastRun) ? <span className={cn("block", muted)}>{sgRunText(status.lastRun)}</span> : null}
              </dd>
              <dt className={muted}>Next check</dt>
              <dd className="text-dark dark:text-white">
                {status.nextCheckAt ? sgWhen(status.nextCheckAt) : "—"}
                <span className={cn("block", muted)}>{status.schedule}</span>
              </dd>
              <dt className={muted}>Last error</dt>
              <dd className="text-dark dark:text-white">
                {status.lastError ? (
                  <>
                    <span className="text-red">{status.lastError.message}</span> <span className={muted}>({sgWhen(status.lastError.at)})</span>
                    {status.lastError.said ? <span className={cn("block", muted)}>SimplyGo said: {status.lastError.said}</span> : null}
                    {status.lastError.shape ? <code className={cn("block break-all text-xs", muted)}>{status.lastError.shape}</code> : null}
                  </>
                ) : (
                  "None"
                )}
              </dd>
            </dl>

            {status.state === "otp" && status.otp ? (
              <form
                className="space-y-2 rounded-lg border border-stroke p-3 dark:border-stroke-dark"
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
                  SimplyGo emailed a code to {status.email}. Enter it by {sgWhen(status.otp.until)}; {status.otp.triesLeft}{" "}
                  {status.otp.triesLeft === 1 ? "try" : "tries"} left.
                </p>
                <div className="flex gap-2">
                  <Button type="submit" size="sm" isLoading={busy === "code"} disabled={Boolean(busy) || !code.trim()}>
                    Sign in
                  </Button>
                  <Button type="button" variant="ghost" size="sm" disabled={Boolean(busy)} onClick={() => void act("resend", resendSimplyGoCode, "Sent another code")}>
                    Send another code
                  </Button>
                </div>
              </form>
            ) : !status.signedIn || status.state === "signed_out" ? (
              <form
                className="space-y-2 rounded-lg border border-stroke p-3 dark:border-stroke-dark"
                onSubmit={(event) => {
                  event.preventDefault();
                  void act("signin", () => signInSimplyGo(email, password)).then(() => setPassword(""));
                }}
              >
                <label className="block">
                  SimplyGo email
                  <input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} className={field} />
                </label>
                <label className="block">
                  Password
                  <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className={field} />
                </label>
                <p className={muted}>Kept encrypted in Fortuna. On a new device SimplyGo emails a one-time code to enter next.</p>
                <Button type="submit" size="sm" isLoading={busy === "signin"} disabled={Boolean(busy) || !email.trim() || !password}>
                  Sign in
                </Button>
              </form>
            ) : (
              <Button variant="ghost" size="sm" isLoading={busy === "signout"} disabled={Boolean(busy)} onClick={() => void act("signout", signOutSimplyGo, "Signed out")}>
                Sign out
              </Button>
            )}
          </CardContent>
        </Card>
      ) : null}

      {status.enabled && status.cards.length ? (
        <Card>
          <CardHeader>
            <CardTitle>Cards</CardTitle>
            <p className={cn("mt-1 text-sm", muted)}>
              Each journey is booked to the card it was tapped with. Choose the Fortuna card or account for each, make a
              new one, or don&apos;t track it. An EZ-Link card is a wallet: its journeys are spending and its top-ups are
              transfers in.
              {status.journeys.waitingLegs ? ` ${status.journeys.waitingLegs} legs are waiting for a card to be chosen.` : ""}
            </p>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-stroke text-sm dark:divide-dark-3">
              {status.cards.map((card) => {
                const choice = choices[card.id] ?? choiceOf(card);
                const saved = choiceOf(card) === choice && (card.link || card.excluded);
                return (
                  <li key={card.id} className="flex flex-col gap-2 py-3 md:flex-row md:items-center md:justify-between">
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
                    <div className="flex shrink-0 items-center gap-2">
                      <select
                        aria-label={`Where ${card.label} is booked`}
                        value={choice}
                        onChange={(event) => setChoices((value) => ({ ...value, [card.id]: event.target.value }))}
                        className="rounded-lg border border-stroke bg-transparent px-3 py-2 text-sm dark:border-stroke-dark"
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
                      <Button
                        size="sm"
                        variant={saved ? "secondary" : "primary"}
                        isLoading={busy === `link:${card.id}`}
                        disabled={Boolean(busy) || !linkOf(choice) || Boolean(saved)}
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
                        {saved ? "Saved" : "Save"}
                      </Button>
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
          </CardContent>
        </Card>
      ) : null}

      {status.enabled && status.busMrt.prompted ? (
        <Card>
          <CardHeader>
            <CardTitle>BUS/MRT charges</CardTitle>
            <p className={cn("mt-1 text-sm", muted)}>{BUS_MRT_EXPLAINER}</p>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="text-dark dark:text-white">
              {status.busMrt.internal
                ? status.busMrt.accounts.length
                  ? `Internal on ${status.busMrt.accounts.map((account) => account.name).join(", ")}.`
                  : "Internal once a bank card is linked."
                : "Counted as they are."}
            </p>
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
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-stroke p-3 dark:border-stroke-dark">
                <span className="text-dark dark:text-white">
                  {past.count} BUS/MRT {past.count === 1 ? "charge" : "charges"} on linked cards since {past.from} {past.count === 1 ? "isn't" : "aren't"} Internal yet. Mark{" "}
                  {past.count === 1 ? "it" : "them"} Internal too?
                </span>
                <Button
                  size="sm"
                  isLoading={busy === "apply-past"}
                  disabled={Boolean(busy)}
                  onClick={() =>
                    void act("apply-past", applySimplyGoBusMrtToPast, (data) => {
                      setPast(null);
                      return `${data.updated} marked Internal`;
                    })
                  }
                >
                  Mark Internal
                </Button>
                <Button variant="ghost" size="sm" disabled={Boolean(busy)} onClick={() => setPast(null)}>
                  Leave them
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {status.enabled ? (
        <Card>
          <CardHeader>
            <CardTitle>Recent journeys</CardTitle>
            <p className={cn("mt-1 text-sm", muted)}>The last 3 days, {status.journeys.last14Days} in the last 14.</p>
          </CardHeader>
          <CardContent>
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
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
