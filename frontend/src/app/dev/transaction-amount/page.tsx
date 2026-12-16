import { notFound } from "next/navigation";
import { AmountPlacement } from "@/components/dev/AmountPlacement";

/**
 * Design exploration: five places for the amount on the Transactions page's
 * Calendar rows, beside today's row, on sample data, for screenshots. Dev
 * server only; production builds return 404. ?idea=0..5 (0 is today's row),
 * ?theme=dark, ?width=phone.
 */
export default async function TransactionAmountPage({
  searchParams,
}: {
  searchParams: Promise<{ idea?: string; theme?: string; width?: string }>;
}) {
  if (process.env.NODE_ENV === "production") notFound();
  const { idea, theme, width } = await searchParams;
  return <AmountPlacement idea={Number(idea ?? 0)} dark={theme === "dark"} phone={width === "phone"} />;
}
