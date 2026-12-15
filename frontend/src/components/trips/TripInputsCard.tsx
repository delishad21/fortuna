import type { TripAnalytics } from "@/app/actions/trips";
import { Card, CardContent } from "@/components/ui/Card";

interface TripInputsCardProps {
  totals: TripAnalytics["totals"];
  baseCurrency: string;
}

const formatCurrency = (amount: number, currency: string) =>
  new Intl.NumberFormat("en-SG", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(amount);

/** Money put into the trip from the bank, with each input's part of My share. */
export function TripInputsCard({ totals, baseCurrency }: TripInputsCardProps) {
  const inputs = totals.inputBreakdown ?? [];
  if (inputs.length === 0) return null;
  const money = (value: number) => formatCurrency(value, baseCurrency);

  return (
    <Card className="mb-4 rounded-lg border border-stroke dark:border-dark-3">
      <CardContent className="px-4 py-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold text-dark dark:text-white">
            In from the bank
          </h3>
          <span className="text-xs text-dark-5 dark:text-dark-6">
            {money(totals.totalInputs)} in · My share {money(totals.netTripCost)}
          </span>
        </div>
        <div className="mt-2 divide-y divide-stroke dark:divide-dark-3">
          {inputs.map((input) => (
            <div key={input.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <div className="min-w-0">
                <div className="truncate font-medium text-dark dark:text-white">{input.label}</div>
                <div className="text-xs text-dark-5 dark:text-dark-6">
                  {input.kind} · {money(input.amount)}
                </div>
              </div>
              <div className="shrink-0 text-right font-semibold text-dark dark:text-white">
                {money(input.share)}
              </div>
            </div>
          ))}
        </div>
        <p className="mt-1 text-xs text-dark-5 dark:text-dark-6">
          My share spread across the inputs in proportion, for display only.
        </p>
      </CardContent>
    </Card>
  );
}
