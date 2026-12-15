import React, { useState } from "react";
import { tripCategoryOptions } from "../../../frontend/shared/tripBank";
import { NewCategorySheet } from "../newCategory";
import { Choice } from "../ui";
import { useResource } from "../api";

type TripCategory = { id: string; name: string; color: string; icon?: string | null };

export function useTripCategories() {
  return useResource<TripCategory[]>("getCategories", { scope: "trips" });
}

export function TripCategoryChoice({
  categories, label = "Trip category", value, onChange, compact, bulk,
}: {
  categories: ReturnType<typeof useTripCategories>;
  label?: string;
  value: string;
  onChange: (id: string) => void;
  compact?: boolean;
  bulk?: boolean;
}) {
  const [creating, setCreating] = useState(false);
  return (
    <>
      <Choice
        label={label}
        compact={compact}
        value={value}
        placeholder={categories.loading ? "Loading…" : "Set category"}
        options={[
          ...(bulk ? [] : [{ label: "Uncategorized", value: "" }]),
          ...tripCategoryOptions(categories.data || []).map((category) => ({
            label: category.name, value: category.id, color: category.color, icon: category.icon ?? null,
          })),
        ]}
        onChange={onChange}
        onAdd={() => setCreating(true)}
        addLabel="New trip-only category"
      />
      {creating && (
        <NewCategorySheet
          visible tripOnly
          onClose={() => setCreating(false)}
          onCreated={(category) => {
            categories.setData((current) => [...(current || []), category]);
            onChange(category.id);
          }}
        />
      )}
    </>
  );
}
