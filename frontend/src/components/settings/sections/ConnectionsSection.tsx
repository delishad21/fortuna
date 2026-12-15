"use client";

import { EmailReaderPanel } from "@/components/settings/EmailReaderPanel";
import { SimplyGoPanel } from "@/components/settings/SimplyGoPanel";

/** Settings › Connections: the services Fortuna reads entries from, one card each (Gmail and SimplyGo). */
export function ConnectionsSection() {
  return (
    <div className="grid items-start gap-6 xl:grid-cols-2">
      <EmailReaderPanel />
      <SimplyGoPanel />
    </div>
  );
}
