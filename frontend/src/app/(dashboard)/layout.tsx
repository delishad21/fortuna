"use client";

import { Sidebar } from "@/components/Layouts/Sidebar";
import { Header } from "@/components/Layouts/Header";
import { SidebarProvider } from "@/components/Layouts/sidebar-context";
import { HeaderProvider } from "@/components/Layouts/header-context";
import { usePathname } from "next/navigation";

const pageConfig: Record<
  string,
  { title: string; subtitle?: string; showBack?: boolean; backHref?: string }
> = {
  "/chat": { title: "Chat" },
  "/dashboard": {
    title: "Dashboard",
  },
  "/import": {
    title: "Import Transactions",
  },
  "/imports": {
    title: "Imports",
  },
  "/transactions": {
    title: "Transactions",
  },
  "/review": {
    title: "To review",
  },
  "/review/staged": {
    title: "To review",
  },
  "/trips": {
    title: "Trips",
  },
  "/analytics": {
    title: "Analytics",
  },
  "/reimbursements": {
    title: "Reimbursements",
  },
  "/reimbursements/backfill": {
    title: "Review past items",
    showBack: true,
    backHref: "/reimbursements",
  },
  "/categories": {
    title: "Categories",
  },
  "/settings": {
    title: "Settings",
  },
};

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const config =
    pageConfig[pathname] ||
    (pathname.startsWith("/trips/")
      ? {
          title: "Trip",
          showBack: true,
          backHref: "/trips",
        }
      : pageConfig["/dashboard"]);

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
