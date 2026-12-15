import { notFound } from "next/navigation";
import { getAccounts } from "@/app/actions/accounts";
import { getSources } from "@/app/actions/sources";
import { getSimplyGoStatus } from "@/app/actions/simplygo";
import { getImportRules } from "@/app/actions/importRules";
import { AccountPage } from "@/components/settings/accounts/AccountPage";

/** Settings › Accounts & cards › one account. */
export default async function AccountSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [accounts, sources, simplyGo, rules] = await Promise.all([
    getAccounts({ includeArchived: true }).catch(() => []),
    getSources().catch(() => []),
    getSimplyGoStatus(),
    getImportRules().catch(() => []),
  ]);
  const account = accounts.find((a) => a.id === decodeURIComponent(id));
  if (!account) notFound();
  return (
    <AccountPage
      key={account.id}
      initialAccount={account}
      accounts={accounts}
      initialSources={sources}
      initialSimplyGo={simplyGo.data ?? null}
      rules={rules}
    />
  );
}
