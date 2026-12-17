"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { TextInput } from "@/components/ui/TextInput";
import { setMerchantLogo } from "@/app/actions/accounts";

type LogoResult = { imageId: string | null; transactions: number };

/**
 * Under a transaction's image: the merchant's logo found automatically can be
 * replaced from another website, or turned off, for all of that merchant's
 * entries with an automatic logo. An image set by hand stays as it is.
 * A staged row passes `setLogo` (it has no transaction yet) and can turn the
 * logo off before one is found (`canTurnOff`).
 */
export function MerchantLogoControl({
  transactionId,
  setLogo,
  canTurnOff = false,
  imageSource,
  hasImage,
  onChanged,
}: {
  transactionId?: string;
  setLogo?: (website: string | null) => Promise<LogoResult>;
  canTurnOff?: boolean;
  imageSource: string | null | undefined;
  hasImage: boolean;
  onChanged: (imageId: string | null, imageSource: string | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [domain, setDomain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const run = async (website: string | null) => {
    setBusy(true);
    setError("");
    try {
      const result = setLogo ? await setLogo(website) : await setMerchantLogo(transactionId as string, website);
      onChanged(result.imageId, result.imageId ? "auto" : null);
      setEditing(false);
      setDomain("");
      setNote(
        result.imageId
          ? `Used for ${result.transactions} ${result.transactions === 1 ? "entry" : "entries"} from this merchant.`
          : "No logo for this merchant from now on.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change the merchant's logo");
    } finally {
      setBusy(false);
    }
  };

  const automatic = imageSource === "auto" && hasImage;
  return (
    <div className="mt-2 text-xs text-dark-5 dark:text-dark-6">
      {editing ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (domain.trim()) void run(domain.trim());
          }}
        >
          <TextInput value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="Website, e.g. grab.com" autoFocus />
          <Button type="submit" size="sm" isLoading={busy} disabled={!domain.trim()}>
            Use
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {automatic && <span>Logo found for this merchant.</span>}
          <button type="button" className="underline-offset-2 hover:text-dark hover:underline dark:hover:text-white" disabled={busy} onClick={() => setEditing(true)}>
            {automatic ? "Use another website" : "Merchant logo from a website"}
          </button>
          {(automatic || canTurnOff) && (
            <button type="button" className="underline-offset-2 hover:text-dark hover:underline dark:hover:text-white" disabled={busy} onClick={() => void run(null)}>
              No logo for this merchant
            </button>
          )}
        </div>
      )}
      {note && !error && <p className="mt-1">{note}</p>}
      {error && <p className="mt-1 text-red">{error}</p>}
    </div>
  );
}
