"use client";

import { ConnectionPanel } from "@/components/chat/ConnectionPanel";
import { InstructionsPanel } from "@/components/settings/InstructionsPanel";
import { RulesPanel } from "@/components/settings/RulesPanel";
import { LearnedPanel } from "@/components/settings/LearnedPanel";
import type { UserProfile } from "@/app/actions/user";
import type { Category } from "@/app/actions/categories";
import type { Account } from "@/lib/accountTypes";
import type { ImportRule } from "@/app/actions/importRules";
import type { ClassificationPattern } from "@/app/actions/classificationPatterns";
import type { ParserOption } from "@/lib/parsers";

interface RulesSectionProps {
  user: UserProfile | null;
  accounts: Account[];
  categories: Category[];
  initialImportRules: ImportRule[];
  parserOptions: ParserOption[];
  initialClassificationPatterns: ClassificationPattern[];
}

/**
 * Settings › Rules & AI, in the order Fortuna classifies: your instructions,
 * then rules as plain sentences, then what it learned from your history
 * (folded away), and the AI provider at the bottom.
 */
export function RulesSection({
  user,
  accounts,
  categories,
  initialImportRules,
  parserOptions,
  initialClassificationPatterns,
}: RulesSectionProps) {
  return (
    <div className="flex flex-col gap-6">
      <InstructionsPanel accounts={accounts} />
      <RulesPanel
        initialRules={initialImportRules}
        accounts={accounts}
        categories={categories}
        parserOptions={parserOptions}
      />
      <LearnedPanel user={user} initialPatterns={initialClassificationPatterns} />
      <ConnectionPanel />
    </div>
  );
}
