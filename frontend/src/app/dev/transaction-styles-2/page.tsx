import { notFound } from "next/navigation";
import { TransactionStylesRound2, type Round2View } from "@/components/dev/TransactionStylesRound2";

/**
 * Design exploration, round 2: eight transaction-row designs with a category
 * stripe, on sample data, for screenshots. Dev server only; production builds
 * return 404. ?design=1..8, ?view=list|staged|review, ?theme=dark.
 */
export default async function TransactionStylesRound2Page({
  searchParams,
}: {
  searchParams: Promise<{ design?: string; view?: string; theme?: string }>;
}) {
  if (process.env.NODE_ENV === "production") notFound();
  const { design, view, theme } = await searchParams;
  const shown: Round2View = view === "staged" || view === "review" ? view : "list";
  return <TransactionStylesRound2 design={Number(design ?? 1)} view={shown} dark={theme === "dark"} />;
}
