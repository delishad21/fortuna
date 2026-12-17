"use client";

import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { ImageUploadField } from "@/components/ui/ImageUploadField";
import { MerchantLogoControl } from "@/components/transactions/MerchantLogoControl";
import { useCellDraft } from "@/components/transaction-table/hooks/useCellDraft";

type Payload = Record<string, any>;
type Category = { id: string; name: string; color: string; icon?: string | null };

/**
 * What a saved transaction's editor offers that a staged row's cells don't,
 * as cells of the open row's Details: its image (uploaded, or the merchant's
 * logo) and its balance. Changes go on the row's payload and are committed
 * with it.
 */

/** The row's image in a small circle, Upload or Replace, and where a logo comes from. */
export function DraftImageCell({
  payload,
  categories,
  disabled,
  onUpload,
  onRemove,
  setLogo,
}: {
  payload: Payload;
  categories: Category[];
  disabled?: boolean;
  onUpload: (base64: string) => Promise<void>;
  onRemove: () => Promise<void>;
  /** Sets the merchant's logo (or none) and puts it on the row. */
  setLogo: (website: string | null) => Promise<{ imageId: string | null; transactions: number }>;
}) {
  const imageId = typeof payload.imageId === "string" ? payload.imageId : null;
  const category = categories.find((item) => item.id === payload.categoryId);
  return (
    <div className="flex flex-col gap-1">
      <ImageUploadField
        size={36}
        imageUrl={imageId ? `/api/images/${imageId}` : null}
        fallback={<CategoryIcon category={category} size={36} />}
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
  );
}

/** The balance after this row, as the statement shows it; saved when left. */
export function DraftBalanceInput({
  payload,
  disabled,
  onBalanceChange,
}: {
  payload: Payload;
  disabled?: boolean;
  onBalanceChange: (balance: number | null) => void;
}) {
  const balance = useCellDraft(
    payload.balance === null || payload.balance === undefined ? "" : String(payload.balance),
    (text) => {
      const value = text.trim() ? Number.parseFloat(text) : null;
      onBalanceChange(value === null || Number.isFinite(value) ? value : null);
    },
  );
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label="Balance"
      value={balance.draft}
      placeholder="-"
      disabled={disabled}
      onChange={(event) => balance.setDraft(event.target.value)}
      onBlur={balance.commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") (event.target as HTMLInputElement).blur();
      }}
      className="h-9 w-36 rounded-lg border border-stroke bg-transparent px-3 text-sm text-dark outline-none focus:border-primary disabled:opacity-50 dark:border-dark-3 dark:text-white"
    />
  );
}
