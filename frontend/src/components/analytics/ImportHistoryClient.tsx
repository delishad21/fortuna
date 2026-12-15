"use client";
import { TABS, withCount } from "@/lib/glossary";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PageTabs } from "@/components/ui/PageTabs";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { ImportSummaryCard } from "@/components/analytics/ImportSummaryCard";
import { getAgentDraft } from "@/app/actions/agentDrafts";
import { AgentDraftReviewClient } from "@/components/import/AgentDraftReviewClient";
import { ImportClient } from "@/components/import/ImportClient";
import { StatementsList } from "@/components/import/StatementsList";
import { StagedImportsList } from "@/components/import/StagedImportsList";
import { isOpenDraft } from "@/lib/stagedDrafts";

type ImportSummary = {
  key: string;
  filename: string;
  batchFilename?: string;
  parserId: string | null;
  importedAt: string | null;
  startDate: string | null;
  endDate: string | null;
  totalIn: number;
  totalOut: number;
  net: number;
  transactionCount: number;
};

export function ImportHistoryClient({
  imports,
  agentDrafts = [],
  accountNumbers,
  parserOptions,
  initialTab = "import",
}: {
  imports: ImportSummary[];
  agentDrafts?: Array<Record<string, any>>;
  accountNumbers: Array<{
    id: string;
    accountIdentifier: string;
    color: string;
  }>;
  parserOptions: Array<{
    value: string;
    label: string;
    description: string;
  }>;
  initialTab?: "import" | "staged" | "history" | "statements";
}) {
  const router = useRouter();
  const [tab, setTab] = useState(initialTab);
  const [commitNotice, setCommitNotice] = useState("");
  const [selectedDraftIds, setSelectedDraftIds] = useState<Set<string>>(
    new Set(),
  );
  const [showTogether, setShowTogether] = useState(false);
  const [detailedDrafts, setDetailedDrafts] = useState<
    Array<Record<string, any>>
  >([]);
  const [loadingTogether, setLoadingTogether] = useState(false);
  const staged = agentDrafts.filter(isOpenDraft);
  const reviewSelected = async (draftIds: string[]) => {
    if (!draftIds.length) return;
    setLoadingTogether(true);
    try {
      setDetailedDrafts(
        await Promise.all(
          staged
            .filter((draft) => draftIds.includes(draft.id))
            .map((draft) =>
              getAgentDraft(draft.id).then((result) => result.draft),
            ),
        ),
      );
      setShowTogether(true);
    } finally {
      setLoadingTogether(false);
    }
  };
  return (
    <div className="flex h-full flex-col gap-6">
      <PageTabs
        tabs={[
          { key: "import", label: TABS.imports.import },
          { key: "staged", label: withCount(TABS.imports.staged, staged.length) },
          { key: "history", label: TABS.imports.history },
          { key: "statements", label: TABS.imports.statements },
        ]}
        activeTab={tab}
        onChange={setTab}
      />
      {tab === "import" && (
        <div className="min-h-0 flex-1">
          <ImportClient
            initialAccountNumbers={accountNumbers}
            parserOptions={parserOptions}
            onStaged={(drafts) => {
              setDetailedDrafts(drafts);
              setSelectedDraftIds(new Set(drafts.map((draft) => String(draft.id))));
              setShowTogether(true);
              setTab("staged");
              router.refresh();
            }}
          />
        </div>
      )}
      {tab === "staged" && (
        <>
          {showTogether ? (
            <AgentDraftReviewClient
              initialDrafts={detailedDrafts as any}
              embedded
              reviewActionLeft={
                <Button
                  variant="secondary"
                  onClick={() => setShowTogether(false)}
                >
                  Change staged imports
                </Button>
              }
              onCommitted={() => {
                setShowTogether(false);
                setDetailedDrafts([]);
                setSelectedDraftIds(new Set());
                setCommitNotice("Selected staged imports committed successfully.");
                setTab("history");
                router.refresh();
              }}
            />
          ) : (
            <StagedImportsList
              drafts={staged}
              selectedDraftIds={selectedDraftIds}
              onSelectedChange={setSelectedDraftIds}
              onReview={(ids) => void reviewSelected(ids)}
              reviewing={loadingTogether}
              draftHref={(id) => `/imports/drafts/${id}`}
              onUpload={() => setTab("import")}
            />
          )}
        </>
      )}
      {tab === "statements" && <StatementsList />}
      {tab === "history" && (
        <>
          {commitNotice && (
            <p role="status" className="rounded-lg border border-green/30 bg-green/10 p-3 text-sm text-dark dark:text-white">
              {commitNotice}
            </p>
          )}
          <Card>
            <CardHeader>
              <CardTitle>Previous Imports</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {imports.length === 0 ? (
                <div className="py-10 text-center text-sm text-dark-5 dark:text-dark-6">
                  No imports yet.
                </div>
              ) : (
                imports.map((item) => (
                  <ImportSummaryCard key={item.key} item={item} />
                ))
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
