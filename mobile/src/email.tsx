import React, { useState } from "react";
import { Linking, RefreshControl, View } from "react-native";
import { useApi, useResource } from "./api";
import { useChatApi } from "./chat/api";
import { Button, Card, confirm, fmtWhen, Group, Input, KeyValue, ListItem, notice, Pill, Screen, Section, State, toast, Txt } from "./ui";
import { ConnectionStatus } from "./connections";
import { GmailSetupSheet } from "./gmailSetup";
import {
  aiCostText,
  kindLabel,
  TEMPLATE_STATUS_LABEL,
  templateRecord,
  type EmailReaderStatus,
  type EmailTemplateRow,
} from "../../frontend/shared/emailReader";
import { currentTimeZone } from "./timezone";
import { connectionWhen, emailBanksText, emailRunText, emailSummary, type ConnectionAction } from "../../frontend/shared/connections";

const TONES = { active: "green", candidate: "purple", broken: "red", retired: "neutral", rejected: "neutral" } as const;

/**
 * Settings › Connections › Gmail, as on the web: the read-only mailbox and
 * Fortuna's bank email reader in one card. Status, last and next check,
 * Check now and Pause; the address and app password only when connecting or
 * replacing it; templates, senders and AI reads behind "Show details".
 */
export function GmailScreen({ navigation }: any) {
  const { call } = useApi();
  const chat = useChatApi();
  const status = useResource<EmailReaderStatus>("getEmailReaderStatus");
  const [busy, setBusy] = useState<string | null>(null);
  const [history, setHistory] = useState(false);
  const [details, setDetails] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [address, setAddress] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [guide, setGuide] = useState(false);
  const data = status.data;

  const run = async (key: string, work: () => Promise<unknown>, done?: string | ((result: any) => string | void)) => {
    if (busy) return;
    setBusy(key);
    try {
      const result = await work();
      const words = typeof done === "function" ? done(result) : done;
      if (words) toast(words);
      await status.reload();
    } catch (error) {
      notice(error);
    } finally {
      setBusy(null);
    }
  };
  const act = (key: string, operation: string, args: unknown[], done?: string | ((result: any) => string | void)) =>
    run(key, () => call(operation, ...args), done);

  if (!data) return <Screen><State {...status} /></Screen>;
  const summary = emailSummary(data, new Date(), currentTimeZone());
  const connected = data.connection.connected;
  const showForm = !connected || formOpen;
  const mailAddress = address ?? data.connection.address ?? "";
  const current = data.templates.filter((row) => ["active", "candidate", "broken"].includes(row.status));
  const earlier = data.templates.filter((row) => !["active", "candidate", "broken"].includes(row.status));
  const runText = emailRunText(data.lastRun);
  const banks = emailBanksText(data.templates);
  const check = () =>
    act("check", "checkEmailNow", [], (result: { status: string; error?: string }) =>
      result?.status === "error" ? result.error : result?.status === "paused" ? "Reading is paused" : "Checked",
    );
  const onProblem: Partial<Record<ConnectionAction, () => void>> = {
    connect: () => setFormOpen(true),
    reconnect: () => setFormOpen(true),
    resume: () => void act("pause", "setEmailReaderPaused", [false]),
    check: () => void check(),
    open_ai: () => navigation.navigate("AIConnection"),
  };
  const action = summary.problem?.action;

  const template = (row: EmailTemplateRow, button?: { title: string; onPress: () => void }) => (
    <ListItem
      key={row.id}
      icon="document-text-outline"
      title={`${row.bank} · ${kindLabel(row.kind)}`}
      subtitle={`${templateRecord(row)}${row.origin === "ai" ? " · learned" : ""}${row.note ? `\n${row.note}` : ""}`}
      right={
        <View style={{ alignItems: "flex-end", gap: 6 }}>
          <Pill label={TEMPLATE_STATUS_LABEL[row.status]} tone={TONES[row.status]} />
          {button ? <Button title={button.title} ghost compact disabled={Boolean(busy)} onPress={button.onPress} /> : null}
        </View>
      }
    />
  );

  return (
    <Screen refreshControl={<RefreshControl refreshing={status.loading} onRefresh={() => void status.reload()} />}>
      <ConnectionStatus
        icon="mail-outline"
        title="Gmail"
        summary={summary}
        rows={[...(runText ? ([["Last read", runText]] as Array<[string, string]>) : []), ...(banks ? ([["Banks", banks]] as Array<[string, string]>) : [])]}
        onProblem={action && !(showForm && (action === "connect" || action === "reconnect")) ? onProblem[action] : undefined}
        problemBusy={(action === "check" && busy === "check") || (action === "resume" && busy === "pause")}
      >
        {connected ? (
          <View style={{ flexDirection: "row", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            <Button
              title="Check now"
              secondary
              compact
              loading={busy === "check"}
              disabled={data.paused || Boolean(busy)}
              onPress={() => void check()}
            />
            <Button
              title={data.paused ? "Resume" : "Pause"}
              secondary
              compact
              loading={busy === "pause"}
              disabled={Boolean(busy)}
              onPress={() => void act("pause", "setEmailReaderPaused", [!data.paused])}
            />
            {!formOpen ? <Button title="Change app password" ghost compact disabled={Boolean(busy)} onPress={() => setFormOpen(true)} /> : null}
          </View>
        ) : null}
      </ConnectionStatus>

      {showForm ? (
        <Card>
          <Txt bold>{connected ? "New app password" : "Connect Gmail"}</Txt>
          {!connected ? (
            <>
              <Txt size={14}>Fortuna needs a Google app password. Setting one up takes a few steps in your Google Account.</Txt>
              <Button title="How to set this up" secondary compact icon="book-outline" onPress={() => setGuide(true)} />
            </>
          ) : null}
          <Input
            label="Gmail address"
            value={mailAddress}
            onChangeText={setAddress}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            placeholder="you@gmail.com"
          />
          <Input
            label="App password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Google app password"
            placeholder="16-letter app password"
          />
          <Txt muted size={13}>
            Google doesn’t list app passwords in its menus; open the page directly (2-Step Verification must be on). Fortuna keeps it encrypted and only reads mail.
          </Txt>
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            <Button title="Create an app password" secondary compact onPress={() => void Linking.openURL("https://myaccount.google.com/apppasswords")} />
            <Button title="How to set this up" ghost compact onPress={() => setGuide(true)} />
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button
              title="Save and test"
              compact
              loading={busy === "save"}
              disabled={Boolean(busy) || !mailAddress.trim() || !password.trim()}
              onPress={() =>
                void run(
                  "save",
                  async () => {
                    await chat("/mail", { method: "PUT", body: { address: mailAddress, password } });
                    setPassword("");
                    setFormOpen(false);
                  },
                  "Gmail connected. The test sign-in worked.",
                )
              }
            />
            {connected ? <Button title="Cancel" ghost compact disabled={Boolean(busy)} onPress={() => setFormOpen(false)} /> : null}
          </View>
        </Card>
      ) : null}

      {connected ? (
        <Button title={details ? "Hide details" : "Show details"} ghost compact icon={details ? "chevron-up" : "chevron-down"} onPress={() => setDetails((value) => !value)} />
      ) : null}

      {connected && details ? (
        <>
          <Section title="Mailbox">
            <Card>
              <KeyValue label="Address" value={data.connection.address ?? ""} />
              {data.mailboxCheck ? <Txt size={13} tone={data.mailboxCheck.status === "ok" ? undefined : "red"}>{data.mailboxCheck.detail}</Txt> : null}
              <KeyValue label="Last worked" value={connectionWhen(data.lastSuccessAt, currentTimeZone())} />
              {data.lastError ? <Txt muted size={13}>{`Last error (${connectionWhen(data.lastErrorAt, currentTimeZone())}): ${data.lastError}`}</Txt> : null}
              <KeyValue
                label="AI, 30 days"
                value={`${data.aiLast30Days.calls} ${data.aiLast30Days.calls === 1 ? "email" : "emails"}${data.aiLast30Days.costUsd ? ` · US$${data.aiLast30Days.costUsd.toFixed(4)}` : ""}${data.waitingForAi ? ` · ${data.waitingForAi} waiting` : ""}`}
              />
              <Txt muted size={13}>Fortuna only reads this mailbox: it never marks, moves, deletes or sends mail.</Txt>
            </Card>
          </Section>

          <Section title="Email layouts" hint="How Fortuna reads each bank's alert layout in code. New layouts are read by the AI and learned after three readings agree.">
            <Group>
              {current.map((row) =>
                template(
                  row,
                  row.status !== "candidate" ? { title: "Retire", onPress: () => void act(`retire:${row.id}`, "retireEmailTemplate", [row.id]) } : undefined,
                ),
              )}
              {!current.length ? <ListItem icon="document-text-outline" title="None yet" /> : null}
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

          <Section title="Senders" hint="Senders on your accounts are always read; others only when an email looks like a transaction, and Fortuna asks before adding a bank or card.">
            <Group>
              {data.senders.approved.map((row) => (
                <ListItem
                  key={`${row.sourceId}:${row.sender}`}
                  icon="mail-outline"
                  title={row.sender}
                  subtitle={`${row.account}${row.card ? ` ••${row.card}` : ""} · ${row.channel}${row.enabled ? "" : " · off"}`}
                />
              ))}
              {!data.senders.approved.length ? <ListItem icon="mail-outline" title="No email senders on your accounts yet" /> : null}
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
                  subtitle={`${row.sender} · ${fmtWhen(row.receivedAt)}${row.reason ? `\n${row.reason}` : ""}`}
                  value={aiCostText(row.costUsd, row.provider)}
                />
              ))}
              {!data.recentAi.length ? <ListItem icon="sparkles-outline" title="Nothing yet" subtitle="Every email so far was read by a template" /> : null}
            </Group>
          </Section>

          <Button
            title="Disconnect Gmail"
            danger
            secondary
            compact
            disabled={Boolean(busy)}
            onPress={() =>
              confirm(
                "Disconnect Gmail?",
                "Fortuna stops reading bank alert emails and deletes the saved app password.",
                () =>
                  run(
                    "disconnect",
                    async () => {
                      await chat("/mail", { method: "DELETE" });
                      setAddress(null);
                      setFormOpen(false);
                    },
                    "Gmail disconnected",
                  ),
                "Disconnect",
              )
            }
          />
        </>
      ) : null}
      <GmailSetupSheet visible={guide} onClose={() => setGuide(false)} />
    </Screen>
  );
}
