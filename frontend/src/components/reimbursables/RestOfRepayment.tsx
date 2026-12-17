"use client";

import { useEffect, useState } from "react";
import { getCategories } from "@/app/actions/categories";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { formatCurrency } from "@/components/analytics/parts";

/**
 * Links that cover only part of the money in: asks what the rest is (Income,
 * Transfer, Internal…) so it isn't counted as unused reimbursement money, or
 * leaves it unused. Undo from the Reimbursements tab.
 */
export function RestOfRepayment({
  amountIn,
  linked,
  busy,
  onSave,
  onBack,
}: {
  amountIn: number;
  linked: number;
  busy: boolean;
  /** The rest's category, or null to leave it as money in not yet matched. */
  onSave: (categoryId: string | null) => void;
  onBack: () => void;
}) {
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [categoryId, setCategoryId] = useState("");
  useEffect(() => {
    getCategories({ scope: "main" })
      .then((rows) => {
        const usable = rows.filter((row) => row.name !== "Reimbursement");
        setCategories(usable);
        setCategoryId((current) => current || usable.find((row) => row.name === "Income")?.id || "");
      })
      .catch(() => undefined);
  }, []);
  const rest = Math.round((amountIn - linked) * 100) / 100;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-dark dark:text-white">
        Linking <span className="font-semibold">{formatCurrency(linked)}</span>. What is the other{" "}
        <span className="font-semibold">{formatCurrency(rest)}</span> of {formatCurrency(amountIn)}?
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={categoryId}
          onChange={setCategoryId}
          placeholder="Choose a category"
          options={categories.map((category) => ({ value: category.id, label: category.name }))}
          size="sm"
          className="min-w-[180px]"
          menuStrategy="fixed"
          menuPlacement="auto"
        />
        <Button size="sm" disabled={busy || !categoryId} onClick={() => onSave(categoryId)}>
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => onSave(null)}>
          Leave unmatched
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onBack}>
          Back
        </Button>
      </div>
    </div>
  );
}
