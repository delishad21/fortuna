"use client";

import { useId } from "react";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { ImageUploadField } from "@/components/ui/ImageUploadField";
import { MerchantLogoControl } from "@/components/transactions/MerchantLogoControl";
import { useCellDraft } from "@/components/transaction-table/hooks/useCellDraft";
import { stagedRowOriginal } from "@/lib/foreignAmounts";

type Payload = Record<string, any>;
type Category = { id: string; name: string; color: string; icon?: string | null };

const fieldLabel = "mb-2 font-medium text-dark dark:text-white";

/**
 * What a saved transaction's editor offers that a staged row's cells don't:
 * its image (uploaded, or the merchant's logo), its balance and, read-only,
 * a foreign amount. Changes go on the row's payload and are committed with it.
 */
export function DraftRowExtras({
  payload,
  categories,
  disabled,
  onUpload,
  onRemove,
  setLogo,
  onBalanceChange,
}: {
  payload: Payload;
  categories: Category[];
  disabled?: boolean;
  onUpload: (base64: string) => Promise<void>;
  onRemove: () => Promise<void>;
  /** Sets the merchant's logo (or none) and puts it on the row. */
  setLogo: (website: string | null) => Promise<{ imageId: string | null; transactions: number }>;
  onBalanceChange: (balance: number | null) => void;
}) {
  const imageId = typeof payload.imageId === "string" ? payload.imageId : null;
  const category = categories.find((item) => item.id === payload.categoryId);
  const original = stagedRowOriginal(payload);
  const balanceId = useId();
  const balance = useCellDraft(
    payload.balance === null || payload.balance === undefined ? "" : String(payload.balance),
    (text) => {
      const value = text.trim() ? Number.parseFloat(text) : null;
      onBalanceChange(value === null || Number.isFinite(value) ? value : null);
    },
  );

  return (
    <div className="flex flex-wrap gap-x-8 gap-y-4">
      <div className="min-w-0">
        <div className={fieldLabel}>Image</div>
        <ImageUploadField
          imageUrl={imageId ? `/api/images/${imageId}` : null}
          fallback={<CategoryIcon category={category} size={48} />}
          onUpload={onUpload}
          onRemove={onRemove}
        />
        {!disabled && (
          <MerchantLogoControl
            setLogo={setLogo}
            canTurnOff
            imageSource={payload.imageSource ?? null}
            hasImage={Boolean(imageId)}
            onChanged={() => undefined}
          />
        )}
      </div>
      <div>
        <label className={`block ${fieldLabel}`} htmlFor={balanceId}>
          Balance
        </label>
        <input
          id={balanceId}
          type="text"
          inputMode="decimal"
          value={balance.draft}
          placeholder="-"
          disabled={disabled}
          onChange={(event) => balance.setDraft(event.target.value)}
          onBlur={balance.commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") (event.target as HTMLInputElement).blur();
          }}
          className="w-36 rounded-lg border border-stroke bg-transparent px-3 py-2 text-sm text-dark outline-none focus:border-primary disabled:opacity-50 dark:border-dark-3 dark:text-white"
        />
        {original && (
          <p className="mt-2 text-xs text-dark-5 dark:text-dark-6">
            Charged {original}; the amounts are SGD.
          </p>
        )}
      </div>
    </div>
  );
}
