import { type ReactNode } from "react";
import { cardTile, type AccountCard } from "@/lib/accountTypes";
import { solidFill } from "@/lib/tint";
import { cn } from "@/lib/utils";

/**
 * A card filled solid in a deeper shade of an account's colour, deep enough
 * for its white text to meet WCAG AA (solidFill): the dashboard's account
 * cards and the payment-card tiles.
 */
export function SolidCard({ color, className, children }: { color: string; className?: string; children: ReactNode }) {
  const { fill, ink } = solidFill(color);
  return (
    <div className={cn("rounded-xl p-3 shadow-card sm:p-4", className)} style={{ backgroundColor: fill, color: ink }}>
      {children}
    </div>
  );
}

/**
 * A payment card as a tile in its account's colour: its kind (the nickname)
 * at top left, the network at top right, and the last 4 digits large at the
 * bottom. `children` sit at bottom right (actions, a status).
 */
export function PaymentCardTile({
  color,
  card,
  className,
  children,
}: {
  color: string;
  card: Pick<AccountCard, "last4" | "nickname"> & { network: string | null };
  className?: string;
  children?: ReactNode;
}) {
  const { kind, network, last4 } = cardTile(card);
  return (
    <SolidCard color={color} className={cn("flex min-h-36 flex-col justify-between gap-6 sm:p-5", className)}>
      <div className="flex items-start justify-between gap-3">
        <span className="truncate text-sm font-medium">{kind}</span>
        {network && <span className="shrink-0 text-sm font-bold tracking-wider">{network}</span>}
      </div>
      <div className="flex items-end justify-between gap-3">
        <p className="figure whitespace-nowrap text-xl font-medium tracking-[0.2em] sm:text-2xl">
          <span aria-hidden>••••</span>
          <span className="sr-only">Card ending</span> {last4}
        </p>
        {children}
      </div>
    </SolidCard>
  );
}
