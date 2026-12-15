import { getCategories } from "@/app/actions/categories";
import { getAccountNumbers } from "@/app/actions/accountNumbers";
import { getAccounts } from "@/app/actions/accounts";
import { getCurrentUser } from "@/app/actions/user";
import { bootstrapDefaultImportRules, getImportRules } from "@/app/actions/importRules";
import {
  getAppliedClassificationSummary,
  getClassificationPatterns,
} from "@/app/actions/classificationPatterns";
import { getParserOptions } from "@/lib/parsers";
import { RulesSection } from "@/components/settings/sections/RulesSection";
import { SettingsSectionFrame } from "@/components/settings/SettingsSectionFrame";

export default async function RulesSettingsPage() {
  try {
    await bootstrapDefaultImportRules();
  } catch (error) {
    console.error("Failed to bootstrap import rules:", error);
  }

  const [
    user,
    categories,
    accountIdentifiers,
    accounts,
    importRules,
    parserOptions,
    classificationPatterns,
    appliedClassificationSummary,
  ] = await Promise.all([
    getCurrentUser(),
    getCategories({ scope: "management" }),
    getAccountNumbers(),
    getAccounts({ includeArchived: true }).catch((error) => {
      console.error("Failed to load accounts:", error);
      return [];
    }),
    getImportRules(),
    getParserOptions("bank"),
    getClassificationPatterns(),
    getAppliedClassificationSummary(),
  ]);

  return (
    <SettingsSectionFrame section="rules">
      <RulesSection
        user={user}
        accounts={accounts}
        categories={categories}
        accountIdentifiers={accountIdentifiers}
        initialImportRules={importRules}
        parserOptions={parserOptions}
        initialClassificationPatterns={classificationPatterns}
        initialAppliedClassificationSummary={appliedClassificationSummary}
      />
    </SettingsSectionFrame>
  );
}
