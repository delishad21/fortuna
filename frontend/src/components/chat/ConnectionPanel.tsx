"use client";
import { formatTimeIn } from "@/lib/timezone";
import { useTimeZone } from "@/components/providers/TimeZoneProvider";
import { RULES } from "@/lib/glossary";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import {
  CatalogModel,
  chatApi,
  Connection,
  DeviceLogin,
  effortFor,
  effortLabel,
  modelLabel,
} from "@/lib/chat/client";
const DEFAULT_LABEL = {
  codex: "gpt-6.2-sol · Low reasoning",
  openrouter: "openai/gpt-6-luna-pro",
};
const selectClass =
  "mt-2 w-full rounded-lg border border-stroke bg-white p-3 dark:border-stroke-dark dark:bg-gray-dark";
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
  const [catalog, setCatalog] = useState<CatalogModel[] | null>(null),
    [model, setModel] = useState(connection.model),
    [effort, setEffort] = useState(connection.effort),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  async function open() {
    setLoading(true);
    setError("");
    try {
      const { models } = await chatApi<{ models: CatalogModel[] }>(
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
      await chatApi(`/connections/${provider}/model`, {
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
    <div className="space-y-3">
      {!catalog && (
        <Button
          variant="secondary"
          disabled={disabled || loading}
          onClick={() => void open()}
        >
          {loading ? "Loading models…" : "Change model"}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-red">
          {error}
        </p>
      )}
      {catalog && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              Model
              <select
                className={selectClass}
                value={chosen ? model : ""}
                onChange={(e) => {
                  const next = catalog.find((m) => m.id === e.target.value);
                  setModel(e.target.value);
                  setEffort(effortFor(next, effort));
                }}
              >
                {!chosen && <option value="">Choose a model…</option>}
                {catalog.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            {!!chosen?.efforts.length && (
              <label className="block text-sm">
                Reasoning effort
                <select
                  className={selectClass}
                  value={effort || ""}
                  onChange={(e) => setEffort(e.target.value)}
                >
                  {chosen.efforts.map((value) => (
                    <option key={value} value={value}>
                      {effortLabel(value)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <p className="text-sm text-dark-5 dark:text-dark-6">
            Lower effort and smaller models answer sooner but may miss steps
            in multi-step work such as matching repayments.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={loading || !chosen} onClick={() => void save()}>
              Save model
            </Button>
            <Button
              variant="ghost"
              disabled={loading}
              onClick={() => {
                setCatalog(null);
                setError("");
              }}
            >
              Cancel
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
export function ConnectionPanel() {
  const zone = useTimeZone();
  const [connections, setConnections] = useState<Connection[]>([]),
    [key, setKey] = useState(""),
    [login, setLogin] = useState<DeviceLogin | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const refresh = () => chatApi<Connection[]>("/settings").then(setConnections);
  useEffect(() => {
    void refresh().catch((e) => setMessage(e.message));
  }, []);
  useEffect(() => {
    if (!login || login.status !== "pending") return;
    const timer = setInterval(() => {
      void chatApi<DeviceLogin>(`/connections/codex/login/${login.loginId}`)
        .then((value) => {
          setLogin(value);
          if (value.status === "connected") {
            setMessage("Codex sign-in completed.");
            void refresh();
          }
        })
        .catch((e) => setMessage(e.message));
    }, 3000);
    return () => clearInterval(timer);
  }, [login?.loginId, login?.status]);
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
    <section className="space-y-6" aria-labelledby="ai-heading">
      <div>
        <h2
          id="ai-heading"
          className="text-xl font-semibold text-dark dark:text-white"
        >
          {RULES.aiProvider}
        </h2>
        <p className="mt-2 text-sm text-dark-5 dark:text-dark-6">
          Connect a provider for your Fortuna account. Messages and attached
          statement content are sent to the selected provider. Changing
          providers applies to future messages; conversation history is
          retained.
        </p>
      </div>
      {message && (
        <p
          role="status"
          className="rounded-lg border border-stroke p-3 dark:border-stroke-dark"
        >
          {message}
        </p>
      )}
      {(["codex", "openrouter"] as const).map((provider) => {
        const connection = connections.find((c) => c.provider === provider);
        return (
          <div
            key={provider}
            className="space-y-4 rounded-xl border border-stroke bg-white p-5 shadow-card dark:border-stroke-dark dark:bg-gray-dark"
          >
            <div className="flex flex-wrap justify-between gap-2">
              <div>
                <h3 className="font-semibold text-dark dark:text-white">
                  {provider === "codex" ? "Codex" : "OpenRouter"}
                </h3>
                <p className="text-sm text-dark-5 dark:text-dark-6">
                  {connection
                    ? modelLabel(connection)
                    : DEFAULT_LABEL[provider]}
                </p>
              </div>
              <span className="text-sm">
                {connection?.selected ? "Selected · " : ""}
                {connection?.status || "Not connected"}
              </span>
            </div>
            {provider === "openrouter" && (
              <label className="block text-sm">
                API key{" "}
                {connection?.keyHint && (
                  <span>· saved key ends in {connection.keyHint}</span>
                )}
                <input
                  type="password"
                  autoComplete="off"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  placeholder="Enter your OpenRouter API key"
                  className="mt-2 w-full rounded-lg border border-stroke bg-transparent p-3 dark:border-stroke-dark"
                />
              </label>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy || (provider === "openrouter" && !key.trim())}
                onClick={() =>
                  void act(async () => {
                    if (provider === "codex")
                      setLogin(
                        await chatApi("/connections/codex/start", {
                          method: "POST",
                          body: {},
                        }),
                      );
                    else {
                      await chatApi("/settings", {
                        method: "PUT",
                        body: { provider, key },
                      });
                      setKey("");
                      setMessage(
                        "Key saved. Test the connection before sending a message.",
                      );
                    }
                  })
                }
              >
                {provider === "codex" ? "Sign in with Codex" : "Save API key"}
              </Button>
              {connection && (
                <>
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        const result = await chatApi(
                          `/connections/${provider}/test`,
                          { method: "POST", body: {} },
                        );
                        setMessage(
                          result.connected && result.modelAvailable
                            ? "Connection ready."
                            : result.error ||
                                "The requested model is unavailable. Reconnect or check provider access.",
                        );
                      })
                    }
                  >
                    Test connection
                  </Button>
                  {!connection.selected && (
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        void act(() =>
                          chatApi("/settings", {
                            method: "PUT",
                            body: { provider },
                          }),
                        )
                      }
                    >
                      Use {provider === "codex" ? "Codex" : "OpenRouter"}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await chatApi(`/connections/${provider}/disconnect`, {
                          method: "POST",
                          body: {},
                        });
                        if (provider === "codex") setLogin(null);
                        setMessage(
                          "Disconnected. Active work stopped; saved data is preserved.",
                        );
                      })
                    }
                  >
                    Disconnect
                  </Button>
                </>
              )}
            </div>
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
              <div className="space-y-2 border-l-2 border-primary pl-4">
                <p>Enter this code on the Codex sign-in page:</p>
                <p className="select-all font-mono text-xl font-semibold">
                  {login.userCode}
                </p>
                <a
                  className="text-primary underline"
                  href={login.verificationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open Codex sign-in
                </a>
                <p className="text-sm">
                  {login.status} · expires{" "}
                  {formatTimeIn(login.expiresAt, zone)}
                </p>
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
