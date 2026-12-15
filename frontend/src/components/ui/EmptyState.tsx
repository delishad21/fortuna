import Link from "next/link";
import type { ReactNode } from "react";
import { Loader2, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";

/**
 * What a list shows when it has nothing: an icon, what's missing, why or what
 * to do, and at most one action (a link, or a button).
 */
export function EmptyState({
  icon: Icon,
  title,
  message,
  action,
  className,
}: {
  icon: LucideIcon;
  title: string;
  message?: ReactNode;
  action?: { label: string; href?: string; onClick?: () => void };
  className?: string;
}) {
  return (
    <Card className={className ?? "flex flex-col items-center gap-3 px-6 py-12 text-center"}>
      <span className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Icon className="size-6" />
      </span>
      <div>
        <h3 className="text-lg font-semibold text-dark dark:text-white">{title}</h3>
        {message ? <p className="mt-1 max-w-md text-sm text-dark-5 dark:text-dark-6">{message}</p> : null}
      </div>
      {action ? (
        action.href ? (
          <Link href={action.href}>
            <Button variant="secondary" size="sm">{action.label}</Button>
          </Link>
        ) : (
          <Button variant="secondary" size="sm" onClick={action.onClick}>{action.label}</Button>
        )
      ) : null}
    </Card>
  );
}

/** A list that is still loading: a spinner and what it's loading, never a "0 …" count. */
export function LoadingState({ label }: { label: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-dark-5 dark:text-dark-6">
      <Loader2 className="size-5 animate-spin text-primary" />
      {label}
    </div>
  );
}
