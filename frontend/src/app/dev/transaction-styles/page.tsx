import { notFound } from "next/navigation";
import { TransactionStyles } from "@/components/dev/TransactionStyles";

/**
 * Design exploration: five transaction-row styles on sample data, for
 * screenshots. Dev server only; production builds return 404.
 * ?style=0..5 (0 is today's row), ?theme=dark.
 */
export default async function TransactionStylesPage({
  searchParams,
}: {
  searchParams: Promise<{ style?: string; theme?: string }>;
}) {
  if (process.env.NODE_ENV === "production") notFound();
  const { style, theme } = await searchParams;
  return <TransactionStyles style={Number(style ?? 1)} dark={theme === "dark"} />;
}
