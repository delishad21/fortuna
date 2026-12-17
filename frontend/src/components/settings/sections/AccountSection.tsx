"use client";

import { useState } from "react";
import { Card } from "@/components/ui/Card";
import { TextInput } from "@/components/ui/TextInput";
import { Button } from "@/components/ui/Button";
import { ApiTokensPanel } from "@/components/settings/ApiTokensPanel";
import { ChangePasswordModal } from "@/components/settings/ChangePasswordModal";
import { WorkflowPanel } from "@/components/settings/WorkflowPanel";
import { TimeZoneCard } from "@/components/settings/TimeZoneCard";
import { useNoticeModal } from "@/components/settings/useNoticeModal";
import { changePassword, updateUserProfile, type UserProfile } from "@/app/actions/user";
import { useThemeStore } from "@/lib/stores/themeStore";
import type { ApiTokenSummary } from "@/lib/apiTokens";
import type { WorkflowMode } from "@/lib/workflow";
import { cn } from "@/lib/utils";

function ProfileCard({ user }: { user: UserProfile | null }) {
  const [profile, setProfile] = useState<UserProfile | null>(user);
  const [draft, setDraft] = useState({ name: user?.name || "", username: user?.username || "", email: user?.email || "" });
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const updated = await updateUserProfile({
        name: draft.name.trim() || null,
        username: draft.username.trim(),
        email: draft.email.trim() || null,
      });
      setProfile(updated);
      setEditing(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Failed to update profile");
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <Card className="flex items-center gap-4 p-4">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-lg font-semibold text-white">
          {(profile?.name || profile?.username || "?").slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-dark dark:text-white">{profile?.name || "Your profile"}</p>
          <p className="truncate text-sm text-dark-5 dark:text-dark-6">
            @{profile?.username}
            {profile?.email ? ` · ${profile.email}` : ""}
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
          Edit
        </Button>
      </Card>
    );
  }

  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="grid gap-4 md:grid-cols-2">
        <label className="flex flex-col gap-2 text-sm text-dark dark:text-white">
          Name
          <TextInput value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        </label>
        <label className="flex flex-col gap-2 text-sm text-dark dark:text-white">
          Username
          <TextInput value={draft.username} onChange={(event) => setDraft({ ...draft, username: event.target.value })} />
        </label>
        <label className="flex flex-col gap-2 text-sm text-dark dark:text-white md:col-span-2">
          Email
          <TextInput
            type="email"
            value={draft.email}
            onChange={(event) => setDraft({ ...draft, email: event.target.value })}
          />
        </label>
      </div>
      {error && <p className="text-sm text-red">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={() => setEditing(false)}>
          Cancel
        </Button>
        <Button size="sm" onClick={save} isLoading={saving} disabled={!draft.username.trim()}>
          Save
        </Button>
      </div>
    </Card>
  );
}

function AppearanceCard() {
  const { theme, setTheme } = useThemeStore();
  return (
    <Card className="flex items-center justify-between gap-4 p-4">
      <h3 className="text-sm font-semibold text-dark dark:text-white">Appearance</h3>
      <div role="radiogroup" aria-label="Appearance" className="inline-flex rounded-lg border border-stroke p-0.5 dark:border-dark-3">
        {(["light", "dark"] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={theme === value}
            onClick={() => setTheme(value)}
            className={cn(
              "rounded-md px-3 py-1.5 text-sm",
              theme === value ? "bg-primary text-white" : "text-dark-5 hover:text-dark dark:text-dark-6 dark:hover:text-white",
            )}
          >
            {value === "light" ? "Light" : "Dark"}
          </button>
        ))}
      </div>
    </Card>
  );
}

/** Settings › Account: profile, how Fortuna is used, appearance, time zone, password, signed-in phones and API tokens. */
export function AccountSection({
  user,
  initialWorkflow = null,
  initialApiTokens,
}: {
  user: UserProfile | null;
  initialWorkflow?: { mode: WorkflowMode; chosen: boolean } | null;
  initialApiTokens: ApiTokenSummary[];
}) {
  const [passwordState, setPasswordState] = useState({ current: "", next: "", confirm: "" });
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const { showModal, modal } = useNoticeModal();

  const handlePasswordSave = async () => {
    if (!passwordState.current || !passwordState.next) {
      showModal("warning", "Missing fields", "Fill in all password fields.");
      return;
    }
    if (passwordState.next.length < 6) {
      showModal("warning", "Password too short", "Use at least 6 characters.");
      return;
    }
    if (passwordState.next !== passwordState.confirm) {
      showModal("warning", "Passwords don't match", "The new password and its confirmation are different.");
      return;
    }
    try {
      await changePassword(passwordState.current, passwordState.next);
      setPasswordState({ current: "", next: "", confirm: "" });
      setPasswordModalOpen(false);
      showModal("success", "Password changed", "Your password has been changed.");
    } catch (error) {
      showModal("error", "Couldn't change password", error instanceof Error ? error.message : "Failed to update password");
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <ProfileCard user={user} />

      <WorkflowPanel initial={initialWorkflow} />

      <AppearanceCard />

      <TimeZoneCard />

      <Card className="flex items-center justify-between gap-4 p-4">
        <h3 className="text-sm font-semibold text-dark dark:text-white">Password</h3>
        <Button variant="secondary" size="sm" onClick={() => setPasswordModalOpen(true)}>
          Change password
        </Button>
      </Card>

      <ApiTokensPanel initialTokens={initialApiTokens} />

      <ChangePasswordModal
        isOpen={passwordModalOpen}
        current={passwordState.current}
        next={passwordState.next}
        confirm={passwordState.confirm}
        onChange={setPasswordState}
        onClose={() => setPasswordModalOpen(false)}
        onSave={handlePasswordSave}
      />

      {modal}
    </div>
  );
}
