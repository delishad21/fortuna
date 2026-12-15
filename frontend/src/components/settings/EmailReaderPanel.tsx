"use client";

import { useEffect, useState } from "react";
import { Mail, RefreshCw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import {
  checkEmailNow,
  getEmailReaderStatus,
  retireEmailTemplate,
  rollbackEmailTemplate,
  setEmailReaderPaused,
  setEmailSenderIgnored,
} from "@/app/actions/email";
import {
  aiCostText,
  kindLabel,
  TEMPLATE_STATUS_LABEL,
  templateRecord,
  type EmailReaderStatus,
  type EmailTemplateRow,
} from "@/lib/emailReader";
import { cn } from "@/lib/utils";

const when = (value: string | null) =>
  value
    ? new Date(value).toLocaleString("en-SG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    : "never";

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

const RUN_WORDS: Array<[string, string]> = [
  ["written", "written"],
  ["existing", "already in Fortuna"],
  ["skipped", "skipped"],
  ["not_transaction", "not transactions"],
  ["filtered", "filtered out"],
  ["waiting_ai", "waiting for the AI"],
  ["failed", "failed"],
];

/**
 * Settings › Email: Fortuna's own bank email reader. The connection and last
 * check, pause, the email templates and their record, the senders it reads or
 * ignores, and what the AI read lately.
 */
export function EmailReaderPanel() {
  const [status, setStatus] = useState<EmailReaderStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [showHistory, setShowHistory] = useState(false);

  const refresh = async () => setStatus(await getEmailReaderStatus());
  useEffect(() => {
    void refresh().catch((error) => setMessage((error as Error).message));
  }, []);

  const act = async (key: string, work: () => Promise<unknown>, done?: string) => {
    if (busy) return;
    setBusy(key);
    setMessage("");
    try {
      await work();
      await refresh();
      if (done) setMessage(done);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!status)
    return (
      <Card>
        <CardContent className="py-6 text-sm text-dark-5 dark:text-dark-6">{message || "Loading…"}</CardContent>
      </Card>
    );

  const current = status.templates.filter((template) => ["active", "candidate", "broken"].includes(template.status));
  const history = status.templates.filter((template) => !["active", "candidate", "broken"].includes(template.status));
  const run = status.lastRun ?? {};
  const runText = RUN_WORDS.filter(([key]) => run[key]).map(([key, words]) => `${run[key]} ${words}`).join(", ");
  const check = status.mailboxCheck;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <Mail className="h-6 w-6 shrink-0 text-primary" />
              <div className="min-w-0">
                <CardTitle>Bank emails</CardTitle>
                <p className="mt-1 text-sm text-dark-5 dark:text-dark-6">
                  Fortuna reads your bank alert emails every 5 minutes and adds them to To review. It only reads
                  Gmail; it never marks, moves, deletes or sends mail.
                </p>
              </div>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RefreshCw className="h-4 w-4" />}
                isLoading={busy === "check"}
                disabled={!status.connection.connected || status.paused || Boolean(busy)}
                onClick={() => void act("check", checkEmailNow, "Checked")}
              >
                Check now
              </Button>
              <Button
                variant={status.paused ? "primary" : "secondary"}
                size="sm"
                isLoading={busy === "pause"}
                disabled={Boolean(busy)}
                onClick={() => void act("pause", () => setEmailReaderPaused(!status.paused))}
              >
                {status.paused ? "Resume" : "Pause"}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[10rem_1fr]">
            <dt className="text-dark-5 dark:text-dark-6">Mailbox</dt>
            <dd className="text-dark dark:text-white">
              {status.connection.connected ? (
                status.connection.address
              ) : (
                <a className="text-primary" href="/settings/connections">
                  Connect Gmail in Connections
                </a>
              )}
              {check ? (
                <span className={cn("block", check.status === "ok" ? "text-dark-5 dark:text-dark-6" : "text-red")}>{check.detail}</span>
              ) : null}
            </dd>
            <dt className="text-dark-5 dark:text-dark-6">Reading</dt>
            <dd className="text-dark dark:text-white">{status.paused ? "Paused" : status.running ? "Checking now" : "Every 5 minutes"}</dd>
            <dt className="text-dark-5 dark:text-dark-6">Last check</dt>
            <dd className="text-dark dark:text-white">
              {when(status.lastCheckAt)}
              {runText ? <span className="block text-dark-5 dark:text-dark-6">{runText}</span> : null}
              {status.lastError ? <span className="block text-red">{status.lastError}</span> : null}
            </dd>
            <dt className="text-dark-5 dark:text-dark-6">AI, last 30 days</dt>
            <dd className="text-dark dark:text-white">
              {status.aiLast30Days.calls} {status.aiLast30Days.calls === 1 ? "email" : "emails"}
              {status.aiLast30Days.costUsd ? ` · US$${status.aiLast30Days.costUsd.toFixed(4)}` : ""}
              {status.waitingForAi ? ` · ${status.waitingForAi} waiting` : ""}
            </dd>
          </dl>
          {message ? <p role="status" className="text-dark-5 dark:text-dark-6">{message}</p> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Email templates</CardTitle>
          <p className="mt-1 text-sm text-dark-5 dark:text-dark-6">
            How Fortuna reads each bank's layout, in code. A new or changed layout is read by the AI and learned
            after three readings agree; until ten of its entries are reviewed without a correction, they ask you to
            check them.
          </p>
        </CardHeader>
        <CardContent>
          <TemplateTable
            rows={current}
            busy={busy}
            onRetire={(row) => void act(`retire:${row.id}`, () => retireEmailTemplate(row.id))}
          />
          {history.length ? (
            <div className="mt-4">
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
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Senders</CardTitle>
          <p className="mt-1 text-sm text-dark-5 dark:text-dark-6">
            Senders in Sources are always read. Mail from other senders is read only when it looks like a
            transaction, and asks you before adding a bank, card or account.
          </p>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <ul className="divide-y divide-stroke dark:divide-dark-3">
            {status.senders.approved.map((row) => (
              <li key={`${row.sourceId}:${row.sender}`} className="flex flex-wrap justify-between gap-2 py-2">
                <span className="text-dark dark:text-white">{row.sender}</span>
                <span className="text-dark-5 dark:text-dark-6">
                  {row.account}
                  {row.card ? ` ••${row.card}` : ""} · {row.channel}
                  {row.enabled ? "" : " · off"}
                </span>
              </li>
            ))}
            {!status.senders.approved.length ? <li className="py-2 text-dark-5 dark:text-dark-6">No email sources yet.</li> : null}
          </ul>
          {status.senders.ignored.length ? (
            <div>
              <h4 className="mb-1 font-medium text-dark dark:text-white">Ignored</h4>
              <ul className="divide-y divide-stroke dark:divide-dark-3">
                {status.senders.ignored.map((sender) => (
                  <li key={sender} className="flex items-center justify-between gap-2 py-2">
                    <span className="text-dark dark:text-white">{sender}</span>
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
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Read by the AI lately</CardTitle>
        </CardHeader>
        <CardContent>
          {status.recentAi.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-dark-5 dark:text-dark-6">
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
                        <span className="text-dark-5 dark:text-dark-6">{when(row.receivedAt)}</span>
                      </td>
                      <td className="py-2 pr-4 align-top text-dark dark:text-white">
                        {row.facts?.amount != null
                          ? `${row.facts.direction === "in" ? "+" : "−"}${row.facts.currency} ${row.facts.amount.toFixed(2)} · ${row.facts.merchant ?? ""}`
                          : row.status === "not_transaction"
                            ? "Not a transaction"
                            : row.status.replace(/_/g, " ")}
                        {row.reason ? <span className="block text-dark-5 dark:text-dark-6">{row.reason}</span> : null}
                      </td>
                      <td className="py-2 pr-4 align-top text-dark-5 dark:text-dark-6">{aiCostText(row.costUsd, row.provider)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-dark-5 dark:text-dark-6">Nothing yet: every email so far was read by a template.</p>
          )}
        </CardContent>
      </Card>
    </div>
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
  if (!rows.length) return <p className="text-sm text-dark-5 dark:text-dark-6">None.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-dark-5 dark:text-dark-6">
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
                <span className="text-dark-5 dark:text-dark-6">
                  {row.senders.join(", ")}
                  {row.origin === "ai" ? " · learned" : ""}
                </span>
                {row.note ? <span className="block text-dark-5 dark:text-dark-6">{row.note}</span> : null}
              </td>
              <td className="py-2 pr-4 align-top">
                <Pill status={row.status} />
              </td>
              <td className="py-2 pr-4 align-top text-dark-5 dark:text-dark-6">{templateRecord(row)}</td>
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
