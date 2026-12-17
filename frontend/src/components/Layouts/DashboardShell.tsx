"use client";

import { Sidebar } from "@/components/Layouts/Sidebar";
import { Header } from "@/components/Layouts/Header";
import { SidebarProvider } from "@/components/Layouts/sidebar-context";
import { HeaderProvider } from "@/components/Layouts/header-context";
import { usePathname } from "next/navigation";
import { PAGES } from "@/lib/glossary";

type PageConfig = { title: string; subtitle?: string; showBack?: boolean; backHref?: string };

/**
 * The top bar's title: the page's name from the glossary, at every width.
 * Pages don't repeat it in an H1; a page's own heading names the thing it
 * shows (a statement, a trip, a transaction).
 */
const SECTIONS: Array<[prefix: string, config: PageConfig]> = [
  ["/dashboard", { title: PAGES.dashboard }],
  ["/imports", { title: PAGES.imports }],
  ["/import", { title: PAGES.imports }],
  ["/transactions", { title: PAGES.transactions }],
  ["/review", { title: PAGES.review }],
  ["/trips/", { title: "Trip", showBack: true, backHref: "/trips" }],
  ["/trips", { title: PAGES.trips }],
  ["/analytics", { title: PAGES.analytics }],
  ["/reimbursements", { title: PAGES.reimbursements }],
  ["/chat", { title: PAGES.chat }],
  ["/settings", { title: PAGES.settings }],
];

const pageConfig = (pathname: string): PageConfig =>
  SECTIONS.find(([prefix]) => pathname === prefix || pathname.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`))?.[1] ??
  { title: PAGES.dashboard };

/** The signed-in pages' frame: sidebar, top bar and the page. */
export function DashboardShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const config = pageConfig(pathname);

  return (
    <SidebarProvider>
      <HeaderProvider>
        <div className="flex h-screen overflow-hidden">
          <Sidebar />

          <div className="flex-1 flex flex-col overflow-hidden bg-gray-2 dark:bg-dark-bg">
            <Header
              title={config.title}
              subtitle={config.subtitle}
              showBack={config.showBack}
              backHref={config.backHref}
            />

            <main className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
              <div
                className={
                  pathname === "/chat"
                    ? "h-full w-full"
                    : "h-full w-full p-4 md:p-5 2xl:p-6"
                }
              >
                {children}
              </div>
            </main>
          </div>
        </div>
      </HeaderProvider>
    </SidebarProvider>
  );
}
