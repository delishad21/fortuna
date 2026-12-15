"use client";

import { useState } from "react";
import { User } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { TextInput } from "@/components/ui/TextInput";
import { Button } from "@/components/ui/Button";
import { ApiTokensPanel } from "@/components/settings/ApiTokensPanel";
import { ChangePasswordModal } from "@/components/settings/ChangePasswordModal";
import { WorkflowPanel } from "@/components/settings/WorkflowPanel";
import { useNoticeModal } from "@/components/settings/useNoticeModal";
import { changePassword, updateUserProfile, type UserProfile } from "@/app/actions/user";
import type { ApiTokenSummary } from "@/lib/apiTokens";
import type { WorkflowMode } from "@/lib/workflow";

/** Settings › Account: profile, how Fortuna is used, password and API tokens. */
export function AccountSection({
  user,
  initialWorkflow = null,
  initialApiTokens,
}: {
  user: UserProfile | null;
  initialWorkflow?: { mode: WorkflowMode; chosen: boolean } | null;
  initialApiTokens: ApiTokenSummary[];
}) {
  const [profile, setProfile] = useState<UserProfile | null>(user);
  const [passwordState, setPasswordState] = useState({
    current: "",
    next: "",
    confirm: "",
  });
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const { showModal, modal } = useNoticeModal();

  const handleProfileSave = async () => {
    if (!profile) return;
    try {
      const updated = await updateUserProfile({
        name: profile.name,
        username: profile.username,
        email: profile.email,
      });
      setProfile(updated);
      showModal("success", "Profile Updated", "Your profile has been saved.");
    } catch (error) {
      showModal(
        "error",
        "Update Failed",
        error instanceof Error ? error.message : "Failed to update profile",
      );
    }
  };

  const handlePasswordSave = async () => {
    if (!passwordState.current || !passwordState.next) {
      showModal("warning", "Missing Fields", "Fill in all password fields.");
      return;
    }
    if (passwordState.next.length < 6) {
      showModal(
        "warning",
        "Password Too Short",
        "Password must be at least 6 characters.",
      );
      return;
    }
    if (passwordState.next !== passwordState.confirm) {
      showModal(
        "warning",
        "Passwords Mismatch",
        "New password and confirmation do not match.",
      );
      return;
    }
    try {
      await changePassword(passwordState.current, passwordState.next);
      setPasswordState({ current: "", next: "", confirm: "" });
      setPasswordModalOpen(false);
      showModal(
        "success",
        "Password Updated",
        "Password updated successfully.",
      );
    } catch (error) {
      showModal(
        "error",
        "Password Update Failed",
        error instanceof Error ? error.message : "Failed to update password",
      );
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader className="flex flex-col gap-4">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <User className="h-6 w-6 shrink-0 text-primary" />
              <div className="min-w-0">
                <CardTitle>Profile</CardTitle>
                <p className="text-sm text-dark-5 dark:text-dark-6 mt-1">
                  Update your account details and credentials.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 lg:justify-end">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setPasswordModalOpen(true)}
              >
                Change Password
              </Button>
              <Button variant="primary" size="sm" onClick={handleProfileSave}>
                Save
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <label className="text-xs font-semibold uppercase tracking-wide text-dark-5 dark:text-dark-6">
              Full name
            </label>
            <TextInput
              value={profile?.name || ""}
              onChange={(e) =>
                setProfile((prev) =>
                  prev ? { ...prev, name: e.target.value } : prev,
                )
              }
            />
          </div>
          <div className="flex flex-col gap-2">
            <label className="text-xs font-semibold uppercase tracking-wide text-dark-5 dark:text-dark-6">
              Username
            </label>
            <TextInput
              value={profile?.username || ""}
              onChange={(e) =>
                setProfile((prev) =>
                  prev ? { ...prev, username: e.target.value } : prev,
                )
              }
            />
          </div>
          <div className="flex flex-col gap-2 md:col-span-2">
            <label className="text-xs font-semibold uppercase tracking-wide text-dark-5 dark:text-dark-6">
              Email address
            </label>
            <TextInput
              value={profile?.email || ""}
              onChange={(e) =>
                setProfile((prev) =>
                  prev ? { ...prev, email: e.target.value } : prev,
                )
              }
            />
          </div>
        </CardContent>
      </Card>

      <WorkflowPanel initial={initialWorkflow} />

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
