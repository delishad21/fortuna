"use client";
import { formatDayIn } from "@/lib/timezone";
import { useTimeZone } from "@/components/providers/TimeZoneProvider";
import { TABS, withCount } from "@/lib/glossary";

import { useState } from "react";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Layers } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { PageTabs } from "@/components/ui/PageTabs";
import { StagedImportsList } from "@/components/import/StagedImportsList";
import { isOpenDraft, stagedReviewHref, stagedSummary } from "@/lib/stagedDrafts";

type Tab = "entries" | "staged";

/**
 * To review's two queues: logged entries waiting for a look (the page's
 * children), and statements staged for import, reviewed and committed here.
 */
export function ReviewTabs({
  initialTab,
  entryCount,
  stagedDrafts,
  children,
}: {
  initialTab: Tab;
  entryCount: number;
  stagedDrafts: Array<Record<string, any>>;
  children: ReactNode;
}) {
  const router = useRouter();
  const zone = useTimeZone();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [opening, setOpening] = useState(false);
  const staged = stagedDrafts.filter(isOpenDraft);
  const summary = stagedSummary(staged);
  const labelling = staged.reduce((sum, draft) => sum + Number(draft.reviewSummary?.labelling || 0), 0);
  const expiries = staged.map((draft) => Date.parse(String(draft.expiresAt))).filter(Number.isFinite);
  const firstExpiry = expiries.length
    ? formatDayIn(Math.min(...expiries), zone, false)
    : "";

  const changeTab = (next: Tab) => {
    setTab(next);
    // Keeps the tab across a refresh, without reloading the page.
    window.history.replaceState(null, "", next === "staged" ? "/review?tab=staged" : "/review");
  };
  const open = (draftIds: string[]) => {
    if (!draftIds.length) return;
    setOpening(true);
    router.push(stagedReviewHref(draftIds));
  };

  return (
    <div className="flex flex-col gap-5">
      <PageTabs
        tabs={[
          { key: "entries", label: withCount(TABS.review.entries, entryCount) },
          {
            key: "staged",
            label: staged.length ? `${TABS.review.staged} (${summary.text})` : TABS.review.staged,
          },
        ]}
        activeTab={tab}
        onChange={changeTab}
      />
      {/* Hidden rather than unmounted, so filters and selections survive a switch. */}
      <div className={tab === "entries" ? undefined : "hidden"}>{children}</div>
      {tab === "staged" ? (
        <div className="flex flex-col gap-4">
          {staged.length > 0 ? (
            <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
              <div className="flex items-center gap-3">
                <span className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Layers className="size-5" />
                </span>
                <div>
                  <p className="font-semibold text-dark dark:text-white">{summary.text}</p>
                  <p className="text-sm text-dark-5 dark:text-dark-6">
                    {[
                      labelling ? `${labelling} to label` : "",
                      firstExpiry ? `Expires ${firstExpiry}` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              </div>
              <Button
                isLoading={opening}
                disabled={opening}
                onClick={() => open(staged.map((draft) => String(draft.id)))}
              >
                Review all
              </Button>
            </Card>
          ) : null}
          <StagedImportsList
            drafts={staged}
            selectedDraftIds={selected}
            onSelectedChange={setSelected}
            onReview={open}
            reviewing={opening}
            draftHref={(id) => stagedReviewHref([id])}
          />
        </div>
      ) : null}
    </div>
  );
}
