import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { SETTINGS_SECTIONS, type SettingsSectionKey } from "@/lib/settingsSections";

/** One Settings section's page: its title and, on a phone, the way back from a page inside it. */
export function SettingsSectionFrame({
  section,
  back,
  children,
}: {
  section: SettingsSectionKey;
  /** On a page inside the section (a category), the phone's link back to the section. */
  back?: { href: string; label: string };
  children: ReactNode;
}) {
  const info = SETTINGS_SECTIONS.find((item) => item.key === section)!;
  return (
    <section aria-labelledby={`settings-${section}`} className="flex flex-col gap-4">
      <div>
        {back && (
          <Link href={back.href} className="mb-2 inline-flex items-center gap-1 text-sm text-primary md:hidden">
            <ChevronLeft className="size-4" />
            {back.label}
          </Link>
        )}
        <h2 id={`settings-${section}`} className="text-lg font-semibold text-dark dark:text-white">
          {info.title}
        </h2>
        <p className="text-sm text-dark-5 dark:text-dark-6">{info.hint}</p>
      </div>
      {children}
    </section>
  );
}
