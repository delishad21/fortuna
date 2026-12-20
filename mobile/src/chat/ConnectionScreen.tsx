import { formatTimeIn } from "../../../frontend/shared/timezone";
import { currentTimeZone } from "../timezone";
import React, { useEffect, useState } from "react";
import { Linking, View } from "react-native";
import { Button, Card, Choice, Input, Screen, Txt } from "../ui";
import {
  useChatApi,
  CatalogModel,
  Connection,
  DeviceLogin,
  effortFor,
  effortLabel,
  modelLabel,
} from "./api";
const DEFAULT_LABEL = {
  codex: "gpt-6.2-sol · Low reasoning",
  openrouter: "openai/gpt-6-luna-pro",
};
/** The model and effort a connected provider's next messages use, picked from its live list. */
function ModelSetting({
  provider,
  connection,
  disabled,
  onSaved,
}: {
  provider: Connection["provider"];
  connection: Connection;
  disabled: boolean;
  onSaved: (message: string) => Promise<unknown>;
}) {
  const api = useChatApi(),
    [catalog, setCatalog] = useState<CatalogModel[] | null>(null),
    [model, setModel] = useState(connection.model),
    [effort, setEffort] = useState(connection.effort),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  async function open() {
    setLoading(true);
    setError("");
    try {
      const { models } = await api<{ models: CatalogModel[] }>(
        `/connections/${provider}/models`,
      );
      setCatalog(models);
      setModel(connection.model);
      setEffort(connection.effort);
      if (!models.some((m) => m.id === connection.model))
        setError(
          `${connection.model} is no longer offered by this account. Choose another model.`,
        );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  async function save() {
    setLoading(true);
    setError("");
    try {
      await api(`/connections/${provider}/model`, {
        method: "PUT",
        body: { model, effort },
      });
      setCatalog(null);
      await onSaved(
        `New messages use ${modelLabel({ model, effort }, catalog || [])}. Replies already running keep their model.`,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  const chosen = catalog?.find((m) => m.id === model);
  return (
    <View style={{ gap: 12 }}>
      {!!error && (
        <Txt accessibilityRole="alert" tone="red">
          {error}
        </Txt>
      )}
      {!catalog ? (
        <Button
          title={loading ? "Loading models…" : "Change model"}
          secondary
          disabled={disabled || loading}
          onPress={() => void open()}
        />
      ) : (
        <>
          <Choice
            label="Model"
            value={chosen ? model : null}
            placeholder="Choose a model…"
            options={catalog.map((m) => ({ label: m.name, value: m.id }))}
            onChange={(id: string) => {
              setModel(id);
              setEffort(effortFor(catalog.find((m) => m.id === id), effort));
            }}
          />
          {!!chosen?.efforts.length && (
            <Choice
              label="Reasoning effort"
              value={effort}
              options={chosen.efforts.map((value) => ({
                label: effortLabel(value),
                value,
              }))}
              onChange={setEffort}
            />
          )}
          <Txt muted>
            Lower effort and smaller models answer sooner but may miss steps
            in multi-step work such as matching repayments.
          </Txt>
          <Button
            title="Save model"
            disabled={loading || !chosen}
            onPress={() => void save()}
          />
          <Button
            title="Cancel"
            ghost
            disabled={loading}
            onPress={() => {
              setCatalog(null);
              setError("");
            }}
          />
        </>
      )}
    </View>
  );
}
export function AIConnectionScreen() {
  const api = useChatApi(),
    [connections, setConnections] = useState<Connection[]>([]),
    [key, setKey] = useState(""),
    [login, setLogin] = useState<DeviceLogin | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const refresh = () => api<Connection[]>("/settings").then(setConnections);
  useEffect(() => {
    void refresh().catch((e) => setMessage(e.message));
  }, [api]);
  useEffect(() => {
    if (!login || login.status !== "pending") return;
    const timer = setInterval(
      () =>
        void api<DeviceLogin>(`/connections/codex/login/${login.loginId}`)
          .then((v) => {
            setLogin(v);
            if (v.status === "connected") void refresh();
          })
          .catch((e) => setMessage(e.message)),
      3000,
    );
    return () => clearInterval(timer);
  }, [api, login?.loginId, login?.status]);
  async function act(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      await fn();
      await refresh();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen>
      <Txt bold size={26}>
        AI connection
      </Txt>
      <Txt muted>
        Connect a provider for your Fortuna account. Messages and statement
        content go to the selected provider. Switching applies to future
        messages and keeps your conversation history.
      </Txt>
      {!!message && <Txt accessibilityRole="alert">{message}</Txt>}
      {(["codex", "openrouter"] as const).map((provider) => {
        const connection = connections.find((c) => c.provider === provider);
        return (
          <Card key={provider}>
            <Txt bold size={20}>
              {provider === "codex" ? "Codex" : "OpenRouter"}
            </Txt>
            <Txt muted>
              {connection ? modelLabel(connection) : DEFAULT_LABEL[provider]}
            </Txt>
            <Txt>
              {connection?.selected ? "Selected · " : ""}
              {connection?.status || "Not connected"}
            </Txt>
            {provider === "openrouter" && (
              <>
                <Txt>
                  API key
                  {connection?.keyHint
                    ? ` · ends in ${connection.keyHint}`
                    : ""}
                </Txt>
                <Input
                  value={key}
                  onChangeText={setKey}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  accessibilityLabel="OpenRouter API key"
                  placeholder="Enter your API key"
                />
              </>
            )}
            <Button
              title={
                provider === "codex" ? "Sign in with Codex" : "Save API key"
              }
              disabled={busy || (provider === "openrouter" && !key.trim())}
              onPress={() =>
                void act(async () => {
                  if (provider === "codex")
                    setLogin(
                      await api("/connections/codex/start", {
                        method: "POST",
                        body: {},
                      }),
                    );
                  else {
                    await api("/settings", {
                      method: "PUT",
                      body: { provider, key },
                    });
                    setKey("");
                    setMessage("Key saved. Test your connection to continue.");
                  }
                })
              }
            />
            {connection && (
              <>
                <Button
                  title="Test connection"
                  secondary
                  disabled={busy}
                  onPress={() =>
                    void act(async () => {
                      const result = await api(
                        `/connections/${provider}/test`,
                        { method: "POST", body: {} },
                      );
                      setMessage(
                        result.connected && result.modelAvailable
                          ? "Connection ready."
                          : result.error ||
                              "The requested model is unavailable. Check provider access.",
                      );
                    })
                  }
                />
                {!connection.selected && (
                  <Button
                    title={`Use ${provider === "codex" ? "Codex" : "OpenRouter"}`}
                    secondary
                    disabled={busy}
                    onPress={() =>
                      void act(() =>
                        api("/settings", { method: "PUT", body: { provider } }),
                      )
                    }
                  />
                )}
                <Button
                  title="Disconnect"
                  danger
                  secondary
                  disabled={busy}
                  onPress={() =>
                    void act(async () => {
                      await api(`/connections/${provider}/disconnect`, {
                        method: "POST",
                        body: {},
                      });
                      if (provider === "codex") setLogin(null);
                      setMessage(
                        "Disconnected. Active work stopped; saved data is preserved.",
                      );
                    })
                  }
                />
              </>
            )}
            {connection && connection.status !== "disconnected" && (
              <ModelSetting
                key={`${connection.model}:${connection.effort}`}
                provider={provider}
                connection={connection}
                disabled={busy}
                onSaved={async (text) => {
                  setMessage(text);
                  await refresh();
                }}
              />
            )}
            {provider === "codex" && login && (
              <View style={{ gap: 12 }}>
                <Txt>Enter this code on the Codex sign-in page:</Txt>
                <Txt selectable bold size={24}>
                  {login.userCode}
                </Txt>
                <Button
                  title="Open Codex sign-in"
                  secondary
                  onPress={() => void Linking.openURL(login.verificationUrl)}
                />
                <Txt muted>
                  {login.status} · expires{" "}
                  {formatTimeIn(login.expiresAt, currentTimeZone())}
                </Txt>
              </View>
            )}
          </Card>
        );
      })}
    </Screen>
  );
}
