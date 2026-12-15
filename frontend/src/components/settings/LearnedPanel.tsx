"use client";
import { RULES } from "@/lib/glossary";

import { useState } from "react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { updateAutoLabelSettings, type UserProfile } from "@/app/actions/user";
import {
  rebuildClassificationPatterns,
  updateClassificationPattern,
  type ClassificationPattern,
} from "@/app/actions/classificationPatterns";
import { LEARNED_STATE_LABELS, learnedState, learnedSummary, ruleOutcomeText, type LearnedState } from "@/lib/ruleText";
import { cn } from "@/lib/utils";

const FILTERS: Array<{ key: "all" | LearnedState | "untrusted"; label: string }> = [
  { key: "all", label: "All" },
  { key: "auto", label: LEARNED_STATE_LABELS.auto },
  { key: "untrusted", label: "Not trusted" },
  { key: "off", label: LEARNED_STATE_LABELS.off },
];

const CONFIDENCE_OPTIONS = ["0.5", "0.7", "0.8", "0.9"].map((value) => ({
  value,
  label: `${Math.round(Number(value) * 100)}% sure`,
}));

/**
 * Learned from your history: patterns Fortuna picked up from reviewed entries,
 * the last fallback after rules and the AI. Folded away behind Show details,
 * with auto-filling and the patterns that conflict inside.
 */
export function LearnedPanel({
  user,
  initialPatterns,
}: {
  user: UserProfile | null;
  initialPatterns: ClassificationPattern[];
}) {
  const [patterns, setPatterns] = useState(initialPatterns);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");
  const [autoFill, setAutoFill] = useState({
    enabled: user?.autoLabelEnabled ?? false,
    threshold: user?.autoLabelThreshold ?? 0.5,
  });
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function run(fn: () => Promise<string | void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const done = await fn();
      if (done) setMessage(done);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const saveAutoFill = (enabled: boolean, threshold: number) =>
    run(async () => {
      const updated = await updateAutoLabelSettings(enabled, threshold);
      setAutoFill({ enabled: updated.autoLabelEnabled, threshold: updated.autoLabelThreshold });
    });

  const setStatus = (pattern: ClassificationPattern, status: "auto_apply" | "disabled") =>
    run(async () => {
      const updated = await updateClassificationPattern(pattern.id, { status });
      setPatterns((prev) => prev.map((item) => (item.id === pattern.id ? updated : item)));
    });

  const relearn = () =>
    run(async () => {
      const result = await rebuildClassificationPatterns();
      setPatterns(result.patterns || []);
      return `Learned ${result.rebuiltCount} patterns again from your entries.`;
    });

  const shown = patterns.filter((pattern) => {
    const state = learnedState(pattern);
    if (filter === "all") return true;
    if (filter === "untrusted") return state === "conflicts" || state === "unclear";
    return state === filter;
  });
  const visible = showAll ? shown : shown.slice(0, 12);
  const counts = (key: (typeof FILTERS)[number]["key"]) =>
    key === "all"
      ? patterns.length
      : patterns.filter((pattern) => {
          const state = learnedState(pattern);
          return key === "untrusted" ? state === "conflicts" || state === "unclear" : state === key;
        }).length;

  return (
    <section id="learned" aria-label={RULES.learned}>
      <Card>
        <CardContent className="pt-6">
          <details className="group">
            <summary className="flex cursor-pointer list-none flex-wrap items-baseline justify-between gap-2">
              <span>
                <span className="text-base font-semibold text-dark dark:text-white">{RULES.learned}</span>
                <span className="ml-2 text-sm text-dark-5 dark:text-dark-6">· {learnedSummary(patterns)}</span>
              </span>
              <span className="text-xs font-medium text-primary">
                <span className="group-open:hidden">Show details</span>
                <span className="hidden group-open:inline">Hide details</span>
              </span>
            </summary>
            <div className="mt-4 flex flex-col gap-4">
              <p className="text-sm text-dark-5 dark:text-dark-6">
                Patterns Fortuna picked up from entries you reviewed. Rules and the AI come first; these only fill the
                gaps.
              </p>

              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-stroke px-4 py-3 dark:border-dark-3">
                <label className="inline-flex items-center gap-2 text-sm text-dark dark:text-white">
                  <input
                    type="checkbox"
                    checked={autoFill.enabled}
                    disabled={busy}
                    onChange={(e) => void saveAutoFill(e.target.checked, autoFill.threshold)}
                    className="h-4 w-4 accent-primary"
                  />
                  Fill in imported entries from these patterns
                </label>
                {autoFill.enabled ? (
                  <div className="inline-flex items-center gap-2 text-sm text-dark-5 dark:text-dark-6">
                    when at least
                    <Select
                      size="sm"
                      value={String(autoFill.threshold)}
                      options={
                        CONFIDENCE_OPTIONS.some((option) => Number(option.value) === autoFill.threshold)
                          ? CONFIDENCE_OPTIONS
                          : [
                              ...CONFIDENCE_OPTIONS,
                              {
                                value: String(autoFill.threshold),
                                label: `${Math.round(autoFill.threshold * 100)}% sure`,
                              },
                            ]
                      }
                      onChange={(value) => void saveAutoFill(true, Number(value))}
                    />
                  </div>
                ) : (
                  <span className="text-xs text-dark-5 dark:text-dark-6">Off: they&apos;re shown as suggestions</span>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
                  {FILTERS.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      aria-pressed={filter === item.key}
                      onClick={() => setFilter(item.key)}
                      className={cn(
                        "rounded-full border px-3 py-1 text-xs",
                        filter === item.key
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-stroke text-dark-5 dark:border-dark-3 dark:text-dark-6",
                      )}
                    >
                      {item.label} {counts(item.key)}
                    </button>
                  ))}
                </div>
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => void relearn()}>
                  Learn again from my entries
                </Button>
              </div>

              <ul className="divide-y divide-stroke rounded-lg border border-stroke dark:divide-dark-3 dark:border-dark-3">
                {visible.map((pattern) => {
                  const state = learnedState(pattern);
                  const outcome = ruleOutcomeText({
                    setCategoryName: pattern.category?.name ?? null,
                    setLabel: pattern.label ?? null,
                    markInternal: pattern.markInternal,
                  });
                  return (
                    <li key={pattern.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-sm text-dark dark:text-white">
                          <span className="font-semibold">{pattern.patternValue}</span>
                          {state === "unclear" ? null : <span> → {outcome}</span>}
                        </p>
                        <p className="mt-0.5 text-xs text-dark-5 dark:text-dark-6">
                          {[
                            LEARNED_STATE_LABELS[state],
                            `seen ${pattern.supportCount}×`,
                            pattern.conflictCount > 0 ? `${pattern.conflictCount} disagree` : null,
                            pattern.appliedCount > 0 ? `filled in ${pattern.appliedCount}×` : null,
                            state === "unclear" ? null : `${Math.round(Number(pattern.confidence || 0) * 100)}% sure`,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      {state === "unclear" ? null : state === "auto" ? (
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void setStatus(pattern, "disabled")}>
                          Don&apos;t use
                        </Button>
                      ) : (
                        <Button size="sm" variant="secondary" disabled={busy} onClick={() => void setStatus(pattern, "auto_apply")}>
                          Use automatically
                        </Button>
                      )}
                    </li>
                  );
                })}
                {shown.length === 0 && (
                  <li className="px-3 py-4 text-sm text-dark-5 dark:text-dark-6">
                    {patterns.length === 0
                      ? "Nothing learned yet. Patterns appear once you've reviewed a few entries."
                      : "None here."}
                  </li>
                )}
              </ul>
              {shown.length > visible.length ? (
                <button type="button" className="w-fit text-xs font-medium text-primary" onClick={() => setShowAll(true)}>
                  Show all {shown.length}
                </button>
              ) : null}
              {message && (
                <p role="status" className="text-sm text-dark-5 dark:text-dark-6">
                  {message}
                </p>
              )}
              {error && (
                <p role="alert" className="text-sm text-red">
                  {error}
                </p>
              )}
            </div>
          </details>
        </CardContent>
      </Card>
    </section>
  );
}
