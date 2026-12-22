import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/utils";

/** A grey placeholder bar while the dashboard's data loads. */
function Bone({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-md bg-gray-2 dark:bg-dark-3", className)} />;
}

function SectionBone({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <Card className={cn("flex flex-col gap-4", className)}>
      <Bone className="h-5 w-40" />
      {children}
    </Card>
  );
}

function RowBones({ count }: { count: number }) {
  return (
    <div className="flex flex-col gap-4">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex items-center gap-3">
          <Bone className="size-9 shrink-0 rounded-lg" />
          <div className="flex flex-1 flex-col gap-2">
            <Bone className="h-3.5 w-2/3" />
            <Bone className="h-3 w-1/3" />
          </div>
          <Bone className="h-4 w-16" />
        </div>
      ))}
    </div>
  );
}

/** The month-so-far tab while it loads: the headline cards, the latest entries and the categories. */
export function DailyOverviewSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden="true">
      <div className="grid grid-cols-3 gap-3 sm:gap-4 xl:grid-cols-[2fr_1fr_1fr_1fr]">
        <Card className="col-span-3 flex flex-col gap-4 p-6 xl:col-span-1">
          <Bone className="h-3 w-28" />
          <Bone className="h-9 w-40" />
          <Bone className="h-3 w-48" />
        </Card>
        {[0, 1, 2].map((index) => (
          <Card key={index} className="flex flex-col gap-3 p-4 sm:p-6">
            <Bone className="h-3 w-16" />
            <Bone className="h-6 w-20" />
          </Card>
        ))}
      </div>
      <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
        <SectionBone>
          <RowBones count={6} />
        </SectionBone>
        <SectionBone>
          <RowBones count={5} />
        </SectionBone>
      </div>
    </div>
  );
}

/** The statements/overview tab while it loads. */
export function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden="true">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Bone className="h-8 w-48" />
        <Bone className="h-9 w-44" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Card key={index} className="flex flex-col gap-3">
            <Bone className="h-3 w-20" />
            <Bone className="h-7 w-28" />
            <Bone className="h-3 w-32" />
          </Card>
        ))}
      </div>
      <SectionBone>
        <Bone className="h-[280px] w-full" />
      </SectionBone>
    </div>
  );
}

/** The whole dashboard while the page loads (loading.tsx): the tab bar, then the month so far. */
export function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-label="Loading the dashboard">
      <div className="sticky top-0 z-20 -mx-4 -mt-4 border-b border-stroke bg-white px-4 shadow-sm dark:border-stroke-dark dark:bg-gray-dark md:-mx-5 md:-mt-5 md:px-5 2xl:-mx-6 2xl:-mt-6 2xl:px-6">
        <div className="flex min-h-12 items-center gap-6">
          <Bone className="h-4 w-24" />
          <Bone className="h-4 w-20" />
        </div>
      </div>
      <DailyOverviewSkeleton />
    </div>
  );
}
