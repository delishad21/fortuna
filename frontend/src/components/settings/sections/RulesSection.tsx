"use client";

import { useState } from "react";
import { WandSparkles } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { NumberInput } from "@/components/ui/NumberInput";
import { ConnectionPanel } from "@/components/chat/ConnectionPanel";
import { InstructionsPanel } from "@/components/settings/InstructionsPanel";
import { ManageImportRulesModal } from "@/components/settings/ManageImportRulesModal";
import { useNoticeModal } from "@/components/settings/useNoticeModal";
import { updateAutoLabelSettings, type UserProfile } from "@/app/actions/user";
import type { Category } from "@/app/actions/categories";
import type { AccountIdentifier } from "@/app/actions/accountNumbers";
import type { Account } from "@/lib/accountTypes";
import {
  createImportRule,
  updateImportRule,
  deleteImportRule,
  getImportRules,
  type ImportRule,
} from "@/app/actions/importRules";
import {
  getAppliedClassificationSummary,
  rebuildClassificationPatterns,
  updateClassificationPattern,
  type AppliedClassificationSummaryItem,
  type ClassificationPattern,
  type ClassificationPatternStatus,
} from "@/app/actions/classificationPatterns";
import type { ParserOption } from "@/lib/parsers";

const PREVIEW_CHIP_LIMIT = 4;

interface RulesSectionProps {
  user: UserProfile | null;
  accounts: Account[];
  categories: Category[];
  accountIdentifiers: AccountIdentifier[];
  initialImportRules: ImportRule[];
  parserOptions: ParserOption[];
  initialClassificationPatterns: ClassificationPattern[];
  initialAppliedClassificationSummary: AppliedClassificationSummaryItem[];
}

/** Settings › Rules & AI: classification instructions, import and learned rules, and the AI provider. */
export function RulesSection({
  user,
  accounts,
  categories,
  accountIdentifiers,
  initialImportRules,
  parserOptions,
  initialClassificationPatterns,
  initialAppliedClassificationSummary,
}: RulesSectionProps) {
  const [importRules, setImportRules] = useState<ImportRule[]>(initialImportRules);
  const [classificationPatterns, setClassificationPatterns] = useState<
    ClassificationPattern[]
  >(initialClassificationPatterns);
  const [appliedClassificationSummary, setAppliedClassificationSummary] = useState<
    AppliedClassificationSummaryItem[]
  >(initialAppliedClassificationSummary);
  const [savedAutoLabel, setSavedAutoLabel] = useState({
    enabled: user?.autoLabelEnabled ?? false,
    threshold: user?.autoLabelThreshold ?? 0.5,
  });
  const [autoLabelEnabled, setAutoLabelEnabled] = useState(savedAutoLabel.enabled);
  const [autoLabelThreshold, setAutoLabelThreshold] = useState(savedAutoLabel.threshold);
  const [manageRulesOpen, setManageRulesOpen] = useState(false);
  const { showModal, modal } = useNoticeModal();

  const handleDeleteRule = async (ruleId: string) => {
    if (ruleId.startsWith("temp-")) {
      setImportRules((prev) => prev.filter((rule) => rule.id !== ruleId));
      return;
    }
    showModal(
      "warning",
      "Delete Rule",
      "This will remove the import rule.",
      async () => {
        try {
          await deleteImportRule(ruleId);
          setImportRules((prev) => prev.filter((rule) => rule.id !== ruleId));
          showModal("success", "Rule Deleted", "Import rule removed.");
        } catch (error) {
          showModal(
            "error",
            "Delete Failed",
            error instanceof Error ? error.message : "Failed to delete rule",
          );
        }
      },
    );
  };

  /** The switch saves right away for saved rules; new ones wait for Save Rules. */
  const handleToggleRule = async (ruleId: string, enabled: boolean) => {
    setImportRules((prev) => prev.map((rule) => (rule.id === ruleId ? { ...rule, enabled } : rule)));
    if (ruleId.startsWith("temp-")) return;
    try {
      await updateImportRule(ruleId, { enabled });
    } catch (error) {
      setImportRules((prev) => prev.map((rule) => (rule.id === ruleId ? { ...rule, enabled: !enabled } : rule)));
      showModal(
        "error",
        "Save Failed",
        error instanceof Error ? error.message : "Failed to update the rule",
      );
    }
  };

  const handleSaveAllRules = async () => {
    try {
      for (const rule of importRules) {
        const payload = {
          name: rule.name,
          parserId: rule.parserId || null,
          accountIdentifier: rule.accountIdentifier || null,
          matchType: rule.matchType,
          matchValue: rule.matchValue || null,
          caseSensitive: rule.caseSensitive,
          enabled: rule.enabled,
          setLabel: rule.setLabel || null,
          setCategoryName: rule.setCategoryName || null,
          markInternal: rule.markInternal,
          sortOrder: rule.sortOrder,
          amountMin: rule.amountMin ?? null,
          amountMax: rule.amountMax ?? null,
        };
        if (rule.id.startsWith("temp-")) await createImportRule(payload);
        else await updateImportRule(rule.id, payload);
      }
      // Reload for the origin, scope, examples and hit stats the list shows.
      setImportRules(await getImportRules());
      showModal("success", "Rules Saved", "Import rules updated.");
    } catch (error) {
      showModal(
        "error",
        "Save Failed",
        error instanceof Error ? error.message : "Failed to save import rules",
      );
    }
  };

  const handleSaveAutoLabelSettings = async () => {
    try {
      const updated = await updateAutoLabelSettings(
        autoLabelEnabled,
        autoLabelThreshold,
      );
      setAutoLabelEnabled(updated.autoLabelEnabled);
      setAutoLabelThreshold(updated.autoLabelThreshold);
      setSavedAutoLabel({
        enabled: updated.autoLabelEnabled,
        threshold: updated.autoLabelThreshold,
      });
      showModal("success", "Auto-labelling Saved", "Preferences updated.");
    } catch (error) {
      showModal(
        "error",
        "Save Failed",
        error instanceof Error
          ? error.message
          : "Failed to save auto-labelling settings",
      );
    }
  };

  const handleRebuildClassificationPatterns = async () => {
    try {
      const result = await rebuildClassificationPatterns();
      const summary = await getAppliedClassificationSummary();
      setClassificationPatterns(result.patterns || []);
      setAppliedClassificationSummary(summary);
      showModal(
        "success",
        "Learned Rules Rebuilt",
        `Rebuilt ${result.rebuiltCount} learned classification rules.`,
      );
    } catch (error) {
      showModal(
        "error",
        "Rebuild Failed",
        error instanceof Error ? error.message : "Failed to rebuild learned rules",
      );
    }
  };

  const handlePatternStatusChange = async (
    patternId: string,
    status: ClassificationPatternStatus,
  ) => {
    try {
      const updated = await updateClassificationPattern(patternId, { status });
      setClassificationPatterns((prev) =>
        prev.map((pattern) => (pattern.id === patternId ? updated : pattern)),
      );
    } catch (error) {
      showModal(
        "error",
        "Update Failed",
        error instanceof Error ? error.message : "Failed to update learned rule",
      );
    }
  };

  const isAutoLabelDirty =
    autoLabelEnabled !== savedAutoLabel.enabled ||
    Number(autoLabelThreshold.toFixed(4)) !==
      Number(savedAutoLabel.threshold.toFixed(4));
  const ruleCategories = categories.filter((category) => !category.tripOnly);
  const rulePreview = importRules.slice(0, PREVIEW_CHIP_LIMIT);
  const ruleRemaining = Math.max(importRules.length - PREVIEW_CHIP_LIMIT, 0);
  const learnedPatterns = classificationPatterns.filter(
    (pattern) => pattern.status !== "unresolved",
  );
  const ambiguousPatterns = classificationPatterns.filter(
    (pattern) => pattern.status !== "unresolved" && pattern.conflictCount > 0,
  );
  const unresolvedPatterns = classificationPatterns.filter(
    (pattern) => pattern.status === "unresolved",
  );
  const formatConfidence = (value: number | string) =>
    `${Math.round(Number(value || 0) * 100)}%`;
  const statusLabel = (status: ClassificationPatternStatus) =>
    status.replace(/_/g, " ");

  return (
    <div className="flex flex-col gap-6">
      <InstructionsPanel accounts={accounts} />

      <Card>
        <CardHeader>
          <div className="flex items-center gap-3 min-w-0">
            <WandSparkles className="h-6 w-6 shrink-0 text-primary" />
            <div className="min-w-0">
              <CardTitle>Import Rules</CardTitle>
              <p className="text-sm text-dark-5 dark:text-dark-6 mt-1">
                Auto-label, auto-categorize, and auto-mark imports.
              </p>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="rounded-lg border border-stroke px-4 py-3 dark:border-dark-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h4 className="text-sm font-semibold text-dark dark:text-white">
                  Fixed Rules
                </h4>
                <p className="text-xs text-dark-5 dark:text-dark-6 mt-1">
                  Add and maintain parser-specific matching rules.
                </p>
              </div>
              <Button
                variant="primary"
                size="sm"
                onClick={() => setManageRulesOpen(true)}
              >
                Manage Rules
              </Button>
            </div>
            <div className="mt-3 flex max-h-[68px] flex-wrap gap-2 overflow-hidden text-sm text-dark-5 dark:text-dark-6">
              {rulePreview.map((rule) => (
                <span
                  key={rule.id}
                  className="inline-flex max-w-full items-center gap-2 rounded-full border border-stroke px-3 py-1 dark:border-dark-3"
                >
                  <span className="h-2 w-2 rounded-full bg-primary" />
                  <span className="truncate">{rule.name}</span>
                </span>
              ))}
              {importRules.length === 0 && <span>No import rules yet.</span>}
              {ruleRemaining > 0 && (
                <span className="inline-flex items-center rounded-full border border-stroke px-3 py-1 dark:border-dark-3">
                  +{ruleRemaining} more
                </span>
              )}
            </div>
          </div>

          <div className="mt-4 rounded-lg border border-stroke px-4 py-3 dark:border-dark-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex items-center gap-2">
                <h4 className="text-sm font-semibold text-dark dark:text-white">
                  Auto-labelling
                </h4>
                <span className="rounded-full border border-orange/50 bg-orange/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-orange">
                  Experimental
                </span>
              </div>

              <label className="inline-flex items-center gap-2 text-sm text-dark dark:text-white">
                <Checkbox
                  checked={autoLabelEnabled}
                  onChange={(checked) => setAutoLabelEnabled(checked)}
                />
                Enable
              </label>

              {autoLabelEnabled ? (
                <div className="inline-flex items-center gap-2 text-sm">
                  <span className="text-dark-5 dark:text-dark-6">Threshold</span>
                  <NumberInput
                    value={autoLabelThreshold}
                    step="0.05"
                    min="0"
                    max="1"
                    onChange={(e) => {
                      const value = Number(e.target.value);
                      setAutoLabelThreshold(Number.isFinite(value) ? value : 0.5);
                    }}
                    className="w-[120px]"
                    inputClassName="w-full"
                  />
                </div>
              ) : null}

              <div className="ml-auto">
                <Button
                  variant={
                    isAutoLabelDirty && autoLabelEnabled ? "success" : "secondary"
                  }
                  size="sm"
                  onClick={handleSaveAutoLabelSettings}
                  disabled={!isAutoLabelDirty}
                >
                  Save
                </Button>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <WandSparkles className="h-6 w-6 shrink-0 text-primary" />
              <div className="min-w-0">
                <CardTitle>Learned Rules</CardTitle>
                <p className="text-sm text-dark-5 dark:text-dark-6 mt-1">
                  Review classifier patterns learned from committed transactions.
                </p>
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleRebuildClassificationPatterns}
            >
              Rebuild Learned Rules
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-stroke p-3 dark:border-dark-3">
              <p className="text-xs text-dark-5 dark:text-dark-6">Learned</p>
              <p className="text-2xl font-semibold text-dark dark:text-white">
                {learnedPatterns.length}
              </p>
            </div>
            <div className="rounded-lg border border-stroke p-3 dark:border-dark-3">
              <p className="text-xs text-dark-5 dark:text-dark-6">Auto-apply</p>
              <p className="text-2xl font-semibold text-dark dark:text-white">
                {classificationPatterns.filter((pattern) => pattern.status === "auto_apply").length}
              </p>
            </div>
            <div className="rounded-lg border border-stroke p-3 dark:border-dark-3">
              <p className="text-xs text-dark-5 dark:text-dark-6">Disabled</p>
              <p className="text-2xl font-semibold text-dark dark:text-white">
                {classificationPatterns.filter((pattern) => pattern.status === "disabled").length}
              </p>
            </div>
            <div className="rounded-lg border border-stroke p-3 dark:border-dark-3">
              <p className="text-xs text-dark-5 dark:text-dark-6">Unresolved</p>
              <p className="text-2xl font-semibold text-dark dark:text-white">
                {unresolvedPatterns.length}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-stroke dark:border-dark-3">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-gray-1 text-xs uppercase tracking-wide text-dark-5 dark:bg-dark-3 dark:text-dark-6">
                <tr>
                  <th className="px-3 py-2">Pattern</th>
                  <th className="px-3 py-2">Outcome</th>
                  <th className="px-3 py-2">Confidence</th>
                  <th className="px-3 py-2">Support</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {learnedPatterns.slice(0, 12).map((pattern) => (
                  <tr key={pattern.id} className="border-t border-stroke dark:border-dark-3">
                    <td className="px-3 py-2">
                      <div className="font-medium text-dark dark:text-white">
                        {pattern.patternValue}
                      </div>
                      <div className="text-xs text-dark-5 dark:text-dark-6">
                        {pattern.patternType.replace(/_/g, " ")}
                        {pattern.parserId ? ` · ${pattern.parserId}` : ""}
                        {pattern.direction ? ` · ${pattern.direction}` : ""}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-dark-5 dark:text-dark-6">
                      {pattern.label || "No label"}
                      {pattern.category?.name ? ` · ${pattern.category.name}` : ""}
                      {pattern.markInternal ? " · Internal" : ""}
                    </td>
                    <td className="px-3 py-2 text-dark dark:text-white">
                      {formatConfidence(pattern.confidence)}
                    </td>
                    <td className="px-3 py-2 text-dark-5 dark:text-dark-6">
                      {pattern.supportCount} matches
                      {pattern.conflictCount > 0 ? ` · ${pattern.conflictCount} conflicts` : ""}
                    </td>
                    <td className="px-3 py-2 capitalize text-dark-5 dark:text-dark-6">
                      {statusLabel(pattern.status)}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handlePatternStatusChange(pattern.id, "auto_apply")}
                        >
                          Auto
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => handlePatternStatusChange(pattern.id, "disabled")}
                        >
                          Disable
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
                {learnedPatterns.length === 0 && (
                  <tr>
                    <td className="px-3 py-4 text-dark-5 dark:text-dark-6" colSpan={6}>
                      No learned rules yet. They will appear after imports are committed.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="grid gap-4 xl:grid-cols-3">
            <div className="rounded-lg border border-stroke p-4 dark:border-dark-3">
              <h4 className="text-sm font-semibold text-dark dark:text-white">
                Ambiguous Disabled Rules
              </h4>
              <div className="mt-3 space-y-2 text-sm text-dark-5 dark:text-dark-6">
                {ambiguousPatterns.slice(0, 5).map((pattern) => (
                  <div key={pattern.id} className="rounded-md bg-gray-1 p-2 dark:bg-dark-3">
                    {pattern.patternValue} · {formatConfidence(pattern.confidence)} · {pattern.conflictCount} conflicts
                  </div>
                ))}
                {ambiguousPatterns.length === 0 && <p>No ambiguous disabled rules.</p>}
              </div>
            </div>
            <div className="rounded-lg border border-stroke p-4 dark:border-dark-3">
              <h4 className="text-sm font-semibold text-dark dark:text-white">
                Unresolved Patterns
              </h4>
              <div className="mt-3 space-y-2 text-sm text-dark-5 dark:text-dark-6">
                {unresolvedPatterns.slice(0, 5).map((pattern) => (
                  <div key={pattern.id} className="rounded-md bg-gray-1 p-2 dark:bg-dark-3">
                    {pattern.patternValue} · {pattern.supportCount} occurrences
                  </div>
                ))}
                {unresolvedPatterns.length === 0 && <p>No unresolved repeated patterns.</p>}
              </div>
            </div>
            <div className="rounded-lg border border-stroke p-4 dark:border-dark-3">
              <h4 className="text-sm font-semibold text-dark dark:text-white">
                Applied Rules
              </h4>
              <div className="mt-3 space-y-2 text-sm text-dark-5 dark:text-dark-6">
                {appliedClassificationSummary.slice(0, 5).map((item) => (
                  <div key={`${item.type}-${item.id}`} className="rounded-md bg-gray-1 p-2 dark:bg-dark-3">
                    {item.type === "fixed" ? item.name : item.patternValue || item.name} · {item.appliedCount} applied
                  </div>
                ))}
                {appliedClassificationSummary.length === 0 && <p>No applied rule history yet.</p>}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <ConnectionPanel />

      <ManageImportRulesModal
        isOpen={manageRulesOpen}
        rules={importRules}
        categories={ruleCategories}
        parserOptions={parserOptions}
        accounts={accountIdentifiers}
        onClose={() => setManageRulesOpen(false)}
        onAddRule={() =>
          setImportRules((prev) => [
            ...prev,
            {
              id: `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              name: "New Rule",
              parserId: null,
              matchType: "description_contains",
              matchValue: "",
              caseSensitive: false,
              enabled: true,
              setLabel: null,
              setCategoryName: null,
              markInternal: false,
              sortOrder: prev.length + 1,
            },
          ])
        }
        onRuleChange={(id, updates) =>
          setImportRules((prev) =>
            prev.map((item) => (item.id === id ? { ...item, ...updates } : item)),
          )
        }
        onToggleEnabled={handleToggleRule}
        onDeleteRule={handleDeleteRule}
        onSaveAll={handleSaveAllRules}
      />

      {modal}
    </div>
  );
}
