import { AlertTriangle, CheckCircle2 } from "lucide-react";

/** A line that needs noticing on an approval card. */
export function Notice({
  tone,
  children,
}: {
  tone: "error" | "warning" | "ok";
  children: React.ReactNode;
}) {
  const Icon = tone === "ok" ? CheckCircle2 : AlertTriangle;
  return (
    <p
      className={`flex items-start gap-2 rounded-md px-3 py-2 text-sm ${
        tone === "error"
          ? "bg-red/10 text-red"
          : tone === "warning"
            ? "bg-orange/10 text-orange-dark dark:text-orange"
            : "bg-green/10 text-green dark:text-green-light"
      }`}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}
