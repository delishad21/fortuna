"use client";

import { useState } from "react";
import { Copy, KeyRound, Plus, RefreshCw, ShieldCheck, Smartphone } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { useTimeZone } from "@/components/providers/TimeZoneProvider";
import { formatDayIn } from "@/lib/timezone";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { TextInput } from "@/components/ui/TextInput";
import { createApiToken, revokeApiToken, rotateApiToken } from "@/app/actions/apiTokens";
import { DEFAULT_HERMES_SCOPES, type ApiTokenSummary } from "@/lib/apiTokens";
import {
  API_TOKEN_SCOPES,
  SCOPE_GROUPS,
  SCOPE_LABELS,
  isPhoneSession,
  scopeGroupState,
  scopeSummary,
  toggleScopeGroup,
} from "@/lib/apiTokenScopes";

const formatDate = (value: string | null, zone: string) => (value ? formatDayIn(value, zone) : "never");

const isActive = (token: ApiTokenSummary) =>
  !token.revokedAt && !(token.expiresAt && new Date(token.expiresAt) <= new Date());

const statusText = (token: ApiTokenSummary) =>
  token.revokedAt ? "Revoked" : isActive(token) ? null : "Expired";

/** A token or phone row: what it is, when it was last used, and its actions. */
function TokenRow({
  token,
  icon,
  detail,
  actions,
}: {
  token: ApiTokenSummary;
  icon: React.ReactNode;
  detail?: string;
  actions?: React.ReactNode;
}) {
  const status = statusText(token);
  const zone = useTimeZone();
  return (
    <li className="flex flex-col gap-3 border-b border-stroke px-4 py-3 last:border-b-0 dark:border-dark-3 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="mt-0.5 text-dark-5 dark:text-dark-6">{icon}</span>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-dark dark:text-white">
            {token.name}
            {status && <span className="ml-2 text-xs font-normal text-red">{status}</span>}
          </p>
          <p className="text-xs text-dark-5 dark:text-dark-6">
            Last used {formatDate(token.lastUsedAt, zone)} ·{" "}
            {token.expiresAt ? `expires ${formatDate(token.expiresAt, zone)}` : "no expiry"}
          </p>
          {detail && <p className="mt-0.5 text-xs text-dark-5 dark:text-dark-6">{detail}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
    </li>
  );
}

/** The phones signed in to Fortuna (mobile sessions), each with Sign out. */
export function SignedInPhonesPanel({
  tokens,
  onRevoke,
  busyId,
}: {
  tokens: ApiTokenSummary[];
  onRevoke: (token: ApiTokenSummary, confirmText: string) => void;
  busyId: string | null;
}) {
  const phones = tokens.filter((token) => isPhoneSession(token) && isActive(token));
  return (
    <Card className="overflow-hidden p-0">
      <div className="px-4 pt-4">
        <h3 className="text-sm font-semibold text-dark dark:text-white">Signed-in phones</h3>
        <p className="text-sm text-dark-5 dark:text-dark-6">Phones where you're signed in to the Fortuna app.</p>
      </div>
      {phones.length ? (
        <ul className="mt-2">
          {phones.map((token) => (
            <TokenRow
              key={token.id}
              token={token}
              icon={<Smartphone className="size-4" />}
              actions={
                <Button
                  size="sm"
                  variant="secondary"
                  isLoading={busyId === token.id}
                  onClick={() => onRevoke(token, "Sign this phone out? It will need your password to sign in again.")}
                >
                  Sign out
                </Button>
              }
            />
          ))}
        </ul>
      ) : (
        <p className="p-4 text-sm text-dark-5 dark:text-dark-6">No phones are signed in.</p>
      )}
    </Card>
  );
}

function NewTokenForm({
  onCancel,
  onCreate,
}: {
  onCancel: () => void;
  onCreate: (input: { name: string; scopes: string[]; expiresInDays: number | null }) => Promise<void>;
}) {
  const [name, setName] = useState("Hermes MCP");
  const [expiresInDays, setExpiresInDays] = useState("365");
  const [scopes, setScopes] = useState<string[]>([...DEFAULT_HERMES_SCOPES]);
  const [advanced, setAdvanced] = useState(false);
  const [saving, setSaving] = useState(false);

  return (
    <div className="flex flex-col gap-4 border-t border-stroke p-4 dark:border-dark-3">
      <div className="grid gap-4 md:grid-cols-2">
        <label className="flex flex-col gap-2 text-sm text-dark dark:text-white">
          Name
          <TextInput value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="flex flex-col gap-2 text-sm text-dark dark:text-white">
          Expires in days
          <TextInput
            type="number"
            min="1"
            max="3650"
            value={expiresInDays}
            placeholder="Blank means never"
            onChange={(event) => setExpiresInDays(event.target.value)}
          />
        </label>
      </div>

      <fieldset>
        <legend className="text-sm text-dark dark:text-white">What it can do</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {SCOPE_GROUPS.map((group) => {
            const state = scopeGroupState(group, scopes);
            return (
              <label
                key={group.key}
                className="flex items-start gap-3 rounded-lg border border-stroke px-3 py-2 text-sm dark:border-dark-3"
              >
                <Checkbox
                  checked={state !== "none"}
                  onChange={(checked) => setScopes((current) => toggleScopeGroup(group, current, checked))}
                />
                <span>
                  <span className="block text-dark dark:text-white">
                    {group.label}
                    {state === "some" && <span className="ml-1 text-xs text-dark-5 dark:text-dark-6">(some)</span>}
                  </span>
                  <span className="block text-xs text-dark-5 dark:text-dark-6">{group.hint}</span>
                </span>
              </label>
            );
          })}
        </div>
        <button
          type="button"
          className="mt-3 text-sm text-primary"
          aria-expanded={advanced}
          onClick={() => setAdvanced((open) => !open)}
        >
          {advanced ? "Hide advanced" : "Advanced: choose single permissions"}
        </button>
        {advanced && (
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {API_TOKEN_SCOPES.map((scope) => (
              <label key={scope} className="flex items-start gap-2 text-sm text-dark dark:text-white">
                <Checkbox
                  checked={scopes.includes(scope)}
                  onChange={(checked) =>
                    setScopes((current) =>
                      checked ? [...current, scope] : current.filter((item) => item !== scope),
                    )
                  }
                />
                <span>
                  {SCOPE_LABELS[scope]}
                  <code className="block text-xs text-dark-5 dark:text-dark-6">{scope}</code>
                </span>
              </label>
            ))}
          </div>
        )}
      </fieldset>

      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          size="sm"
          isLoading={saving}
          disabled={!name.trim() || scopes.length === 0}
          onClick={async () => {
            setSaving(true);
            try {
              await onCreate({
                name: name.trim(),
                scopes,
                expiresInDays: expiresInDays.trim() ? Number(expiresInDays) : null,
              });
            } finally {
              setSaving(false);
            }
          }}
        >
          Create token
        </Button>
      </div>
    </div>
  );
}

/** Settings › Account: signed-in phones, then API tokens with the form behind "New token". */
export function ApiTokensPanel({ initialTokens }: { initialTokens: ApiTokenSummary[] }) {
  const [tokens, setTokens] = useState(initialTokens);
  const [creating, setCreating] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const apiTokens = tokens.filter((token) => !isPhoneSession(token));
  const active = apiTokens.filter(isActive);
  const inactive = apiTokens.filter((token) => !isActive(token));

  const reveal = (token: string) => {
    setRevealedToken(token);
    setCopied(false);
  };

  const handleCreate = async (input: { name: string; scopes: string[]; expiresInDays: number | null }) => {
    setError(null);
    try {
      const { token, ...summary } = await createApiToken(input);
      setTokens((current) => [summary, ...current]);
      reveal(token);
      setCreating(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Failed to create token");
    }
  };

  const handleRevoke = async (token: ApiTokenSummary, confirmText: string) => {
    if (!window.confirm(confirmText)) return;
    setBusyId(token.id);
    setError(null);
    try {
      const updated = await revokeApiToken(token.id);
      setTokens((current) => current.map((item) => (item.id === token.id ? updated : item)));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Failed to revoke");
    } finally {
      setBusyId(null);
    }
  };

  const handleRotate = async (token: ApiTokenSummary) => {
    if (!window.confirm("Replace this token with a new one? The old one stops working immediately.")) return;
    setBusyId(token.id);
    setError(null);
    try {
      const { token: secret, ...summary } = await rotateApiToken(token.id);
      const now = new Date().toISOString();
      setTokens((current) => [
        summary,
        ...current.map((item) => (item.id === token.id ? { ...item, revokedAt: item.revokedAt || now } : item)),
      ]);
      reveal(secret);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Failed to rotate token");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <SignedInPhonesPanel tokens={tokens} onRevoke={handleRevoke} busyId={busyId} />

      <Card className="overflow-hidden p-0">
        <div className="flex items-start justify-between gap-4 px-4 pt-4">
          <div>
            <h3 className="text-sm font-semibold text-dark dark:text-white">API tokens</h3>
            <p className="text-sm text-dark-5 dark:text-dark-6">
              For an assistant such as Hermes. Give each one its own token.
            </p>
          </div>
          {!creating && (
            <Button size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>
              New token
            </Button>
          )}
        </div>

        {revealedToken && (
          <div className="m-4 mb-0 rounded-lg border border-orange/40 bg-orange/10 p-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-orange" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-dark dark:text-white">Copy this token now</p>
                <p className="mt-1 text-xs text-dark-5 dark:text-dark-6">
                  It is shown only once. Set it as FINANCE_API_TOKEN in exactly one MCP container.
                </p>
                <code className="mt-3 block overflow-x-auto rounded bg-dark px-3 py-2 text-xs text-white">
                  {revealedToken}
                </code>
                <div className="mt-3 flex gap-2">
                  <Button
                    size="sm"
                    onClick={async () => {
                      await navigator.clipboard.writeText(revealedToken);
                      setCopied(true);
                    }}
                    leftIcon={<Copy className="h-4 w-4" />}
                  >
                    {copied ? "Copied" : "Copy token"}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setRevealedToken(null)}>
                    Done
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}

        {creating && <NewTokenForm onCancel={() => setCreating(false)} onCreate={handleCreate} />}
        {error && <p className="px-4 pt-3 text-sm text-red">{error}</p>}

        {active.length ? (
          <ul className="mt-2">
            {active.map((token) => (
              <TokenRow
                key={token.id}
                token={token}
                icon={<KeyRound className="size-4" />}
                detail={scopeSummary(token.scopes)}
                actions={
                  <>
                    <Button
                      size="sm"
                      variant="secondary"
                      isLoading={busyId === token.id}
                      onClick={() => handleRotate(token)}
                      leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                    >
                      Rotate
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busyId === token.id}
                      onClick={() =>
                        handleRevoke(token, "Revoke this token? Whatever uses it loses access immediately.")
                      }
                    >
                      Revoke
                    </Button>
                  </>
                }
              />
            ))}
          </ul>
        ) : (
          !creating && <p className="p-4 text-sm text-dark-5 dark:text-dark-6">No API tokens.</p>
        )}

        {inactive.length > 0 && (
          <div className="border-t border-stroke dark:border-dark-3">
            <button
              type="button"
              className="px-4 py-3 text-sm text-primary"
              aria-expanded={showInactive}
              onClick={() => setShowInactive((open) => !open)}
            >
              {showInactive ? "Hide" : "Show"} {inactive.length} revoked or expired
            </button>
            {showInactive && (
              <ul>
                {inactive.map((token) => (
                  <TokenRow
                    key={token.id}
                    token={token}
                    icon={<KeyRound className="size-4" />}
                    detail={scopeSummary(token.scopes)}
                  />
                ))}
              </ul>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
