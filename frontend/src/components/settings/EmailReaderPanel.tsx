"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BookOpen, Mail, RefreshCw } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ConnectionCard, DetailBlock, field, muted } from "@/components/settings/ConnectionCard";
import { GmailSetupGuide } from "@/components/settings/GmailSetupGuide";
import {
  checkEmailNow,
  getEmailReaderStatus,
  retireEmailTemplate,
  rollbackEmailTemplate,
  setEmailReaderPaused,
  setEmailSenderIgnored,
} from "@/app/actions/email";
import { chatApi } from "@/lib/chat/client";
import { useTimeZone } from "@/components/providers/TimeZoneProvider";
import { emailBanksText, emailRunText, emailSummary, connectionWhen, type ConnectionAction } from "@/lib/connections";
import {
  aiCostText,
  kindLabel,
  TEMPLATE_STATUS_LABEL,
  templateRecord,
  type EmailReaderStatus,
  type EmailTemplateRow,
} from "@/lib/emailReader";
import { cn } from "@/lib/utils";

const STATUS_TONE: Record<string, string> = {
  active: "bg-green/10 text-green",
  candidate: "bg-primary/10 text-primary",
  broken: "bg-red/10 text-red",
  retired: "bg-gray-2 text-dark-5 dark:bg-dark-3 dark:text-dark-6",
  rejected: "bg-gray-2 text-dark-5 dark:bg-dark-3 dark:text-dark-6",
};

function Pill({ status }: { status: EmailTemplateRow["status"] }) {
  return (
    <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_TONE[status])}>
      {TEMPLATE_STATUS_LABEL[status]}
    </span>
  );
}

/**
 * Settings › Connections › Gmail: the read-only mailbox and Fortuna's bank
 * email reader in one card. The status, last and next check, Check now and
 * Pause; the address and app password only when connecting or replacing it;
 * the mailbox check, email templates, senders and recent AI reads behind
 * "Show details".
 */
export function EmailReaderPanel() {
  const zone = useTimeZone();
  const router = useRouter();
  const [status, setStatus] = useState<EmailReaderStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [address, setAddress] = useState("");
  const [password, setPassword] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);
  const closeGuide = useCallback(() => setGuideOpen(false), []);
  const passwordRef = useRef<HTMLInputElement>(null);

  const refresh = async () => {
    const next = await getEmailReaderStatus();
    setStatus(next);
    if (next?.connection.address) setAddress((value) => value || next.connection.address!);
  };
  useEffect(() => {
    void refresh().catch((error) => setMessage((error as Error).message));
  }, []);

  const act = async (key: string, work: () => Promise<unknown>, done?: string | ((result: any) => string | void)) => {
    if (busy) return;
    setBusy(key);
    setMessage("");
    try {
      const result = await work();
      await refresh();
      const words = typeof done === "function" ? done(result) : done;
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

  const summary = emailSummary(status, new Date(), zone);
  const connected = status.connection.connected;
  const showForm = !connected || formOpen;
  const current = status.templates.filter((template) => ["active", "candidate", "broken"].includes(template.status));
  const history = status.templates.filter((template) => !["active", "candidate", "broken"].includes(template.status));
  const runText = emailRunText(status.lastRun);
  const banks = emailBanksText(status.templates);
  const check = () =>
    act("check", checkEmailNow, (result: { status: string; error?: string }) =>
      result?.status === "error" ? result.error : result?.status === "paused" ? "Reading is paused." : "Checked",
    );
  const openForm = () => {
    setFormOpen(true);
    setTimeout(() => passwordRef.current?.focus(), 0);
  };
  const onProblem: Record<ConnectionAction, (() => void) | undefined> = {
    connect: openForm,
    reconnect: openForm,
    resume: () => void act("pause", () => setEmailReaderPaused(false)),
    check: () => void check(),
    open_ai: () => router.push("/settings/rules"),
    sign_in: undefined,
    enter_code: undefined,
    link_cards: undefined,
    turn_on: undefined,
  };
  const action = summary.problem?.action;

  return (
    <ConnectionCard
      icon={<Mail className="h-6 w-6" />}
      title="Gmail"
      summary={summary}
      rows={[
        ...(runText ? ([["Last read", runText]] as Array<[string, string]>) : []),
        ...(banks ? ([["Banks", banks]] as Array<[string, string]>) : []),
      ]}
      onProblem={action && !(showForm && (action === "connect" || action === "reconnect")) ? onProblem[action] : undefined}
      problemBusy={(action === "check" && busy === "check") || (action === "resume" && busy === "pause")}
      message={message}
      actions={
        connected ? (
          <>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw className="h-4 w-4" />}
              isLoading={busy === "check"}
              disabled={status.paused || Boolean(busy)}
              onClick={() => void check()}
            >
              Check now
            </Button>
            <Button
              variant="secondary"
              size="sm"
              isLoading={busy === "pause"}
              disabled={Boolean(busy)}
              onClick={() => void act("pause", () => setEmailReaderPaused(!status.paused))}
            >
              {status.paused ? "Resume" : "Pause"}
            </Button>
            {!formOpen ? (
              <Button variant="ghost" size="sm" disabled={Boolean(busy)} onClick={openForm}>
                Change app password
              </Button>
            ) : null}
          </>
        ) : null
      }
      details={
        connected ? (
          <>
            <DetailBlock title="Mailbox">
              <dl className="grid grid-cols-[7.5rem_1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className={muted}>Address</dt>
                <dd className="break-all text-dark dark:text-white">{status.connection.address}</dd>
                {status.mailboxCheck ? (
                  <>
                    <dt className={muted}>Right mailbox?</dt>
                    <dd className={status.mailboxCheck.status === "ok" ? "text-dark dark:text-white" : "text-red"}>
                      {status.mailboxCheck.detail}
                    </dd>
                  </>
                ) : null}
                <dt className={muted}>Last worked</dt>
                <dd className="text-dark dark:text-white">{connectionWhen(status.lastSuccessAt, zone)}</dd>
                {status.lastError ? (
                  <>
                    <dt className={muted}>Last error</dt>
                    <dd className="text-dark dark:text-white">
                      {status.lastError} <span className={muted}>({connectionWhen(status.lastErrorAt, zone)})</span>
                    </dd>
                  </>
                ) : null}
                <dt className={muted}>AI, 30 days</dt>
                <dd className="text-dark dark:text-white">
                  {status.aiLast30Days.calls} {status.aiLast30Days.calls === 1 ? "email" : "emails"}
                  {status.aiLast30Days.costUsd ? ` · US$${status.aiLast30Days.costUsd.toFixed(4)}` : ""}
                  {status.waitingForAi ? ` · ${status.waitingForAi} waiting` : ""}
                </dd>
              </dl>
              <p className={cn("text-sm", muted)}>Fortuna only reads this mailbox: it never marks, moves, deletes or sends mail.</p>
            </DetailBlock>

            <DetailBlock
              title="Email layouts"
              hint="How Fortuna reads each bank's alert layout, in code. A new or changed layout is read by the AI and learned after three readings agree; until ten of its entries are reviewed without a correction, they ask you to check them."
            >
              <TemplateTable
                rows={current}
                busy={busy}
                onRetire={(row) => void act(`retire:${row.id}`, () => retireEmailTemplate(row.id))}
              />
              {history.length ? (
                <div>
                  <button type="button" className="text-sm text-primary" onClick={() => setShowHistory((value) => !value)}>
                    {showHistory ? "Hide" : "Show"} earlier versions ({history.length})
                  </button>
                  {showHistory ? (
                    <div className="mt-3">
                      <TemplateTable
                        rows={history}
                        busy={busy}
                        onRollback={(row) => void act(`rollback:${row.id}`, () => rollbackEmailTemplate(row.id), "Rolled back")}
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}
            </DetailBlock>

            <DetailBlock
              title="Senders"
              hint="Senders on your accounts are always read. Mail from other senders is read only when it looks like a transaction, and Fortuna asks you before adding a bank, card or account."
            >
              <ul className="divide-y divide-stroke text-sm dark:divide-dark-3">
                {status.senders.approved.map((row) => (
                  <li key={`${row.sourceId}:${row.sender}`} className="flex flex-wrap justify-between gap-2 py-2">
                    <span className="break-all text-dark dark:text-white">{row.sender}</span>
                    <span className={muted}>
                      {row.account}
                      {row.card ? ` ••${row.card}` : ""} · {row.channel}
                      {row.enabled ? "" : " · off"}
                    </span>
                  </li>
                ))}
                {!status.senders.approved.length ? <li className={cn("py-2", muted)}>No email senders on your accounts yet.</li> : null}
              </ul>
              {status.senders.ignored.length ? (
                <div className="text-sm">
                  <h5 className="mb-1 font-medium text-dark dark:text-white">Ignored</h5>
                  <ul className="divide-y divide-stroke dark:divide-dark-3">
                    {status.senders.ignored.map((sender) => (
                      <li key={sender} className="flex items-center justify-between gap-2 py-2">
                        <span className="break-all text-dark dark:text-white">{sender}</span>
                        <Button
                          variant="ghost"
                          size="sm"
                          isLoading={busy === `unignore:${sender}`}
                          disabled={Boolean(busy)}
                          onClick={() => void act(`unignore:${sender}`, () => setEmailSenderIgnored(sender, false))}
                        >
                          Stop ignoring
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </DetailBlock>

            <DetailBlock title="Read by the AI lately">
              {status.recentAi.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className={muted}>
                      <tr>
                        <th className="py-2 pr-4 font-medium">Email</th>
                        <th className="py-2 pr-4 font-medium">Read as</th>
                        <th className="py-2 pr-4 font-medium">Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stroke dark:divide-dark-3">
                      {status.recentAi.map((row) => (
                        <tr key={row.id}>
                          <td className="py-2 pr-4 align-top">
                            <span className="block text-dark dark:text-white">{row.sender}</span>
                            <span className={muted}>{connectionWhen(row.receivedAt, zone)}</span>
                          </td>
                          <td className="py-2 pr-4 align-top text-dark dark:text-white">
                            {row.facts?.amount != null
                              ? `${row.facts.direction === "in" ? "+" : "−"}${row.facts.currency} ${row.facts.amount.toFixed(2)} · ${row.facts.merchant ?? ""}`
                              : row.status === "not_transaction"
                                ? "Not a transaction"
                                : row.status.replace(/_/g, " ")}
                            {row.reason ? <span className={cn("block", muted)}>{row.reason}</span> : null}
                          </td>
                          <td className={cn("py-2 pr-4 align-top", muted)}>{aiCostText(row.costUsd, row.provider)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className={cn("text-sm", muted)}>Nothing yet: every email so far was read by a template.</p>
              )}
            </DetailBlock>

            <div>
              <Button
                variant="ghost"
                size="sm"
                isLoading={busy === "disconnect"}
                disabled={Boolean(busy)}
                onClick={() =>
                  void act(
                    "disconnect",
                    async () => {
                      await chatApi("/mail", { method: "DELETE" });
                      setAddress("");
                      setFormOpen(false);
                    },
                    "Gmail disconnected. The saved app password was deleted.",
                  )
                }
              >
                Disconnect Gmail
              </Button>
            </div>
          </>
        ) : null
      }
    >
      {showForm ? (
        <form
          className="space-y-3 rounded-lg border border-stroke p-3 text-sm dark:border-stroke-dark"
          onSubmit={(event) => {
            event.preventDefault();
            void act(
              "save",
              async () => {
                await chatApi("/mail", { method: "PUT", body: { address, password } });
                setPassword("");
                setFormOpen(false);
              },
              "Gmail connected. The test sign-in worked.",
            );
          }}
        >
          {!connected ? (
            <div className="flex flex-col items-start gap-2 rounded-lg bg-primary/5 p-3 dark:bg-primary/10">
              <span className="text-dark dark:text-white">
                Fortuna needs a Google app password. Setting one up takes a few steps in your Google Account.
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                leftIcon={<BookOpen className="h-4 w-4" />}
                aria-expanded={guideOpen}
                onClick={() => setGuideOpen(true)}
              >
                How to set this up
              </Button>
            </div>
          ) : null}
          <label className="block">
            Gmail address
            <input
              type="email"
              autoComplete="email"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="you@gmail.com"
              className={field}
            />
          </label>
          <div>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="gmail-app-password">App password</label>
              <button
                type="button"
                aria-expanded={guideOpen}
                className="text-xs font-medium text-primary hover:underline"
                onClick={() => setGuideOpen(true)}
              >
                How to set this up
              </button>
            </div>
            <input
              id="gmail-app-password"
              ref={passwordRef}
              type="password"
              autoComplete="off"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="16-letter Google app password"
              className={field}
            />
          </div>
          <p className={muted}>
            Google doesn&rsquo;t list app passwords in its menus.{" "}
            <a className="underline" href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer">
              <span className="text-primary">Create one here</span>
            </a>{" "}
            (2-Step Verification must be on). Fortuna keeps it encrypted and only reads mail.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" isLoading={busy === "save"} disabled={Boolean(busy) || !address.trim() || !password.trim()}>
              Save and test
            </Button>
            {connected ? (
              <Button type="button" variant="ghost" size="sm" disabled={Boolean(busy)} onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
      <GmailSetupGuide open={guideOpen} onClose={closeGuide} />
    </ConnectionCard>
  );
}

function TemplateTable({
  rows,
  busy,
  onRetire,
  onRollback,
}: {
  rows: EmailTemplateRow[];
  busy: string | null;
  onRetire?: (row: EmailTemplateRow) => void;
  onRollback?: (row: EmailTemplateRow) => void;
}) {
  if (!rows.length) return <p className={cn("text-sm", muted)}>None.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className={muted}>
          <tr>
            <th className="py-2 pr-4 font-medium">Bank</th>
            <th className="py-2 pr-4 font-medium">Layout</th>
            <th className="py-2 pr-4 font-medium">Status</th>
            <th className="py-2 pr-4 font-medium">Record</th>
            <th className="py-2" />
          </tr>
        </thead>
        <tbody className="divide-y divide-stroke dark:divide-dark-3">
          {rows.map((row) => (
            <tr key={row.id}>
              <td className="py-2 pr-4 align-top text-dark dark:text-white">{row.bank}</td>
              <td className="py-2 pr-4 align-top">
                <span className="block text-dark dark:text-white">{kindLabel(row.kind)}</span>
                <span className={muted}>
                  {row.senders.join(", ")}
                  {row.origin === "ai" ? " · learned" : ""}
                </span>
                {row.note ? <span className={cn("block", muted)}>{row.note}</span> : null}
              </td>
              <td className="py-2 pr-4 align-top">
                <Pill status={row.status} />
              </td>
              <td className={cn("py-2 pr-4 align-top", muted)}>{templateRecord(row)}</td>
              <td className="py-2 text-right align-top">
                {onRetire && row.status !== "candidate" && row.status !== "retired" ? (
                  <Button variant="ghost" size="sm" isLoading={busy === `retire:${row.id}`} disabled={Boolean(busy)} onClick={() => onRetire(row)}>
                    Retire
                  </Button>
                ) : null}
                {onRollback ? (
                  <Button variant="ghost" size="sm" isLoading={busy === `rollback:${row.id}`} disabled={Boolean(busy)} onClick={() => onRollback(row)}>
                    Roll back to this
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
