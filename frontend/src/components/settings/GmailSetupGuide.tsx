"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, X } from "lucide-react";
import {
  GMAIL_PRIVACY,
  GMAIL_SETUP_INTRO,
  GMAIL_SETUP_STEPS,
  GMAIL_SETUP_TITLE,
  GMAIL_TROUBLESHOOTING,
  type GmailSetupItem,
  type GmailSetupLink,
} from "../../../shared/gmailSetup";
import { muted } from "@/components/settings/ConnectionCard";
import { cn } from "@/lib/utils";

/**
 * "How to set this up" for Gmail: a side panel on the right, without a
 * backdrop, so the address and app password form stays usable beside it.
 * The words are shared with the phone (shared/gmailSetup.ts).
 */
export function GmailSetupGuide({ open, onClose }: { open: boolean; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-labelledby="gmail-setup-title"
      className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-stroke bg-white shadow-[var(--shadow-dropdown)] dark:border-dark-3 dark:bg-dark-2 sm:w-[28rem]"
    >
      <div className="flex items-center justify-between border-b border-stroke px-5 py-3 dark:border-dark-3">
        <h2 id="gmail-setup-title" className="font-semibold text-dark dark:text-white">
          {GMAIL_SETUP_TITLE}
        </h2>
        <button
          ref={closeRef}
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="rounded-md p-1.5 text-dark-5 hover:bg-gray-1 dark:text-dark-6 dark:hover:bg-dark-3"
        >
          <X className="size-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-5 py-5 text-sm">
        <p className={muted}>{GMAIL_SETUP_INTRO}</p>

        <section className="space-y-3">
          <h3 className="text-base font-semibold text-dark dark:text-white">Set up</h3>
          <ol className="space-y-4">
            {GMAIL_SETUP_STEPS.map((step, index) => (
              <li key={step.title} className="flex gap-3">
                <span
                  aria-hidden
                  className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary"
                >
                  {index + 1}
                </span>
                <Item item={step} />
              </li>
            ))}
          </ol>
        </section>

        <section className="space-y-3 border-t border-stroke pt-5 dark:border-dark-3">
          <h3 className="text-base font-semibold text-dark dark:text-white">Troubleshooting</h3>
          <div className="space-y-4">
            {GMAIL_TROUBLESHOOTING.map((item) => (
              <Item key={item.title} item={item} />
            ))}
          </div>
        </section>

        <section className="space-y-3 border-t border-stroke pt-5 dark:border-dark-3">
          <h3 className="text-base font-semibold text-dark dark:text-white">Privacy</h3>
          <div className="space-y-4">
            {GMAIL_PRIVACY.map((item) => (
              <Item key={item.title} item={item} />
            ))}
          </div>
        </section>
      </div>
    </aside>
  );
}

function Item({ item }: { item: GmailSetupItem }) {
  return (
    <div className="min-w-0 flex-1 space-y-1.5">
      <h4 className="font-medium text-dark dark:text-white">{item.title}</h4>
      {item.body.map((line) => (
        <p key={line} className={muted}>
          {line}
        </p>
      ))}
      {item.links?.map((link) => <LinkRow key={link.href} link={link} />)}
    </div>
  );
}

/** A link that opens in a new tab, with a button that copies its address. */
function LinkRow({ link }: { link: GmailSetupLink }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-stroke px-3 py-2 dark:border-dark-3">
      <a
        href={link.href}
        target="_blank"
        rel="noopener noreferrer"
        className="min-w-0 font-medium hover:underline"
      >
        {/* globals.css sets a { color: inherit } outside Tailwind's layers, so the colour goes on the span. */}
        <span className="flex min-w-0 items-center gap-1.5 text-primary">
          <span className="truncate">{link.label}</span>
          <ExternalLink className="size-3.5 shrink-0" aria-hidden />
        </span>
      </a>
      <button
        type="button"
        aria-label={copied ? "Link copied" : `Copy the ${link.label} link`}
        title={copied ? "Copied" : "Copy link"}
        onClick={() => void navigator.clipboard?.writeText(link.href).then(() => setCopied(true), () => undefined)}
        className={cn("shrink-0 rounded-md p-1.5 hover:bg-gray-1 dark:hover:bg-dark-3", copied ? "text-green" : "text-dark-5 dark:text-dark-6")}
      >
        {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
      </button>
    </div>
  );
}
