"use client";

import { MailConnectionPanel } from "@/components/chat/MailConnectionPanel";
import { EmailReaderPanel } from "@/components/settings/EmailReaderPanel";
import { SimplyGoPanel } from "@/components/settings/SimplyGoPanel";

/** Settings › Connections: the services Fortuna reads entries from (Gmail and SimplyGo). */
export function ConnectionsSection() {
  return (
    <div className="flex flex-col gap-6">
      <MailConnectionPanel />
      <EmailReaderPanel />
      <SimplyGoPanel />
    </div>
  );
}
