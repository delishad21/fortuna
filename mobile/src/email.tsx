import React, { useState } from "react";
import { RefreshControl, View } from "react-native";
import { useApi, useResource } from "./api";
import { Banner, Button, Card, fmtDate, Group, Heading, ListItem, notice, Pill, Screen, Section, State, toast, Txt } from "./ui";
import {
  aiCostText,
  kindLabel,
  TEMPLATE_STATUS_LABEL,
  templateRecord,
  type EmailReaderStatus,
  type EmailTemplateRow,
} from "../../frontend/shared/emailReader";

const TONES = { active: "green", candidate: "purple", broken: "red", retired: "neutral", rejected: "neutral" } as const;

const when = (value: string | null) =>
  value ? new Date(value).toLocaleString("en-SG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "never";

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
 * Settings › Email: Fortuna's own bank email reader, as on the web: the
 * connection and last check, pause, templates, senders and recent AI reads.
 */
export function EmailScreen({ navigation }: any) {
  const { call } = useApi();
  const status = useResource<EmailReaderStatus>("getEmailReaderStatus");
  const [busy, setBusy] = useState<string | null>(null);
  const [history, setHistory] = useState(false);
  const data = status.data;

  const act = async (key: string, operation: string, args: unknown[], done?: string) => {
    if (busy) return;
    setBusy(key);
    try {
      await call(operation, ...args);
      if (done) toast(done);
      await status.reload();
    } catch (error) {
      notice(error);
    } finally {
      setBusy(null);
    }
  };

  if (!data) return <Screen><State {...status} /></Screen>;
  const current = data.templates.filter((row) => ["active", "candidate", "broken"].includes(row.status));
  const earlier = data.templates.filter((row) => !["active", "candidate", "broken"].includes(row.status));
  const run = data.lastRun ?? {};
  const runText = RUN_WORDS.filter(([key]) => run[key]).map(([key, words]) => `${run[key]} ${words}`).join(", ");

  const template = (row: EmailTemplateRow, action?: { title: string; onPress: () => void }) => (
    <ListItem
      key={row.id}
      icon="document-text-outline"
      title={`${row.bank} · ${kindLabel(row.kind)}`}
      subtitle={`${templateRecord(row)}${row.origin === "ai" ? " · learned" : ""}${row.note ? `\n${row.note}` : ""}`}
      right={
        <View style={{ alignItems: "flex-end", gap: 6 }}>
          <Pill label={TEMPLATE_STATUS_LABEL[row.status]} tone={TONES[row.status]} />
          {action ? <Button title={action.title} ghost compact disabled={Boolean(busy)} onPress={action.onPress} /> : null}
        </View>
      }
    />
  );

  return (
    <Screen refreshControl={<RefreshControl refreshing={status.loading} onRefresh={() => void status.reload()} />}>
      <Heading title="Bank emails" subtitle="Fortuna reads your bank alert emails every 5 minutes. It only reads Gmail; it never changes or sends mail." />
      {!data.connection.connected ? (
        <Banner tone="amber" title="Gmail isn't connected" message="Connect it in Settings › Connections › Gmail first." action="Open" onAction={() => navigation.navigate("Gmail")} />
      ) : data.mailboxCheck && data.mailboxCheck.status !== "ok" ? (
        <Banner tone="red" title="Is this the right mailbox?" message={data.mailboxCheck.detail} />
      ) : null}
      {data.lastError ? <Banner tone="amber" message={data.lastError} /> : null}
      <Card>
        <Txt bold>{data.connection.address ?? "No mailbox"}</Txt>
        <Txt muted size={13}>
          {data.paused ? "Paused" : data.running ? "Checking now" : "Every 5 minutes"} · last check {when(data.lastCheckAt)}
        </Txt>
        {runText ? <Txt muted size={13}>{runText}</Txt> : null}
        <Txt muted size={13}>
          AI, last 30 days: {data.aiLast30Days.calls} {data.aiLast30Days.calls === 1 ? "email" : "emails"}
          {data.aiLast30Days.costUsd ? ` · US$${data.aiLast30Days.costUsd.toFixed(4)}` : ""}
          {data.waitingForAi ? ` · ${data.waitingForAi} waiting` : ""}
        </Txt>
        <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
          <Button
            title="Check now"
            secondary
            compact
            loading={busy === "check"}
            disabled={!data.connection.connected || data.paused || Boolean(busy)}
            onPress={() => void act("check", "checkEmailNow", [], "Checked")}
          />
          <Button
            title={data.paused ? "Resume" : "Pause"}
            secondary={!data.paused}
            compact
            loading={busy === "pause"}
            disabled={Boolean(busy)}
            onPress={() => void act("pause", "setEmailReaderPaused", [!data.paused])}
          />
        </View>
      </Card>

      <Section title="Templates" hint="How Fortuna reads each bank's layout in code. New layouts are read by the AI and learned after three readings agree.">
        <Group>
          {current.map((row) =>
            template(
              row,
              row.status !== "candidate" ? { title: "Retire", onPress: () => void act(`retire:${row.id}`, "retireEmailTemplate", [row.id]) } : undefined,
            ),
          )}
        </Group>
        {earlier.length ? (
          <Button title={`${history ? "Hide" : "Show"} earlier versions (${earlier.length})`} ghost compact onPress={() => setHistory((value) => !value)} />
        ) : null}
        {history ? (
          <Group>
            {earlier.map((row) =>
              template(row, { title: "Roll back", onPress: () => void act(`rollback:${row.id}`, "rollbackEmailTemplate", [row.id], "Rolled back") }),
            )}
          </Group>
        ) : null}
      </Section>

      <Section title="Senders" hint="Senders in Sources are always read; others only when an email looks like a transaction, and Fortuna asks before adding a bank or card.">
        <Group>
          {data.senders.approved.map((row) => (
            <ListItem
              key={`${row.sourceId}:${row.sender}`}
              icon="mail-outline"
              title={row.sender}
              subtitle={`${row.account}${row.card ? ` ••${row.card}` : ""} · ${row.channel}${row.enabled ? "" : " · off"}`}
            />
          ))}
          {!data.senders.approved.length ? <ListItem icon="mail-outline" title="No email sources yet" /> : null}
        </Group>
        {data.senders.ignored.length ? (
          <Group>
            {data.senders.ignored.map((sender) => (
              <ListItem
                key={sender}
                icon="eye-off-outline"
                tone="neutral"
                title={sender}
                subtitle="Ignored"
                right={<Button title="Stop ignoring" ghost compact disabled={Boolean(busy)} onPress={() => void act(`unignore:${sender}`, "setEmailSenderIgnored", [sender, false])} />}
              />
            ))}
          </Group>
        ) : null}
      </Section>

      <Section title="Read by the AI lately">
        <Group>
          {data.recentAi.map((row) => (
            <ListItem
              key={row.id}
              icon="sparkles-outline"
              title={
                row.facts?.amount != null
                  ? `${row.facts.direction === "in" ? "+" : "−"}${row.facts.currency} ${row.facts.amount.toFixed(2)} · ${row.facts.merchant ?? ""}`
                  : row.status === "not_transaction"
                    ? "Not a transaction"
                    : row.status.replace(/_/g, " ")
              }
              subtitle={`${row.sender} · ${fmtDate(row.receivedAt)}${row.reason ? `\n${row.reason}` : ""}`}
              value={aiCostText(row.costUsd, row.provider)}
            />
          ))}
          {!data.recentAi.length ? <ListItem icon="sparkles-outline" title="Nothing yet" subtitle="Every email so far was read by a template" /> : null}
        </Group>
      </Section>
    </Screen>
  );
}
