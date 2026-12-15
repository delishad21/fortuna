"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Plus } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { TextInput } from "@/components/ui/TextInput";
import { ColorSelect } from "@/components/ui/ColorSelect";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { CategoryIconSelect } from "@/components/ui/CategoryIconSelect";
import { SettingSwitch } from "@/components/settings/SettingSwitch";
import { useNoticeModal } from "@/components/settings/useNoticeModal";
import { createCategory, type Category } from "@/app/actions/categories";
import { updateAnalyticsCountReimbursable, type UserProfile } from "@/app/actions/user";
import {
  COUNT_IN_SPENDING,
  COUNT_REIMBURSABLE,
  categoryEntryCountText,
  splitCategoriesForSettings,
} from "@/lib/categorySettings";

const categoryHref = (id: string) => `/settings/categories/${id}`;

function CategoryRow({ category }: { category: Category }) {
  return (
    <li className="border-b border-stroke last:border-b-0 dark:border-dark-3">
      <Link
        href={categoryHref(category.id)}
        className="flex items-center gap-3 px-4 py-3 hover:bg-gray-2 dark:hover:bg-dark-2"
      >
        <CategoryIcon category={category} size={32} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-dark dark:text-white">{category.name}</span>
          {!category.tripOnly && category.countInSpending === false && (
            <span className="text-xs text-dark-5 dark:text-dark-6">{COUNT_IN_SPENDING.offTag}</span>
          )}
        </span>
        <span className="shrink-0 text-xs text-dark-5 dark:text-dark-6">{categoryEntryCountText(category)}</span>
        <ChevronRight className="size-4 shrink-0 text-dark-5" />
      </Link>
    </li>
  );
}

function NewCategoryForm({ onCancel, onCreated }: { onCancel: () => void; onCreated: (category: Category) => void }) {
  const [draft, setDraft] = useState({ name: "", color: "#6366f1", icon: "", tripOnly: false });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      onCreated(await createCategory(draft.name.trim(), draft.color, draft.icon || undefined, draft.tripOnly));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Failed to create category");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-center gap-3">
        <ColorSelect value={draft.color} onChange={(color) => setDraft({ ...draft, color })} />
        <CategoryIconSelect
          value={draft.icon}
          name={draft.name}
          color={draft.color}
          onChange={(icon) => setDraft({ ...draft, icon })}
        />
        <TextInput
          value={draft.name}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          placeholder="Name, e.g. Groceries"
          aria-label="Category name"
          className="flex-1"
          autoFocus
        />
      </div>
      <label className="flex items-center gap-3 text-sm text-dark dark:text-white">
        <SettingSwitch
          checked={draft.tripOnly}
          onChange={(tripOnly) => setDraft({ ...draft, tripOnly })}
          label="Trip only"
        />
        Trip only: shown only on trips
      </label>
      {error && <p className="text-sm text-red">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" onClick={save} isLoading={saving} disabled={!draft.name.trim()}>
          Add category
        </Button>
      </div>
    </Card>
  );
}

/** Settings › Categories: the main list, the trip-only list, and how reimbursable spending counts. */
export function CategoriesSection({
  user,
  initialCategories,
}: {
  user: UserProfile | null;
  initialCategories: Category[];
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [countReimbursable, setCountReimbursable] = useState(user?.analyticsCountReimbursable ?? false);
  const { showModal, modal } = useNoticeModal();
  const { main, tripOnly } = splitCategoriesForSettings(initialCategories);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        {!adding && (
          <Button size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>
            Add category
          </Button>
        )}
      </div>
      {adding && (
        <NewCategoryForm
          onCancel={() => setAdding(false)}
          onCreated={(category) => router.push(categoryHref(category.id))}
        />
      )}

      <Card className="overflow-hidden p-0">
        {main.length ? (
          <ul>{main.map((category) => <CategoryRow key={category.id} category={category} />)}</ul>
        ) : (
          <p className="p-4 text-sm text-dark-5 dark:text-dark-6">No categories yet.</p>
        )}
      </Card>

      <div>
        <h3 className="text-sm font-semibold text-dark dark:text-white">Trip only</h3>
        <p className="text-sm text-dark-5 dark:text-dark-6">Shown only on trips, next to the categories above.</p>
      </div>
      <Card className="overflow-hidden p-0">
        {tripOnly.length ? (
          <ul>{tripOnly.map((category) => <CategoryRow key={category.id} category={category} />)}</ul>
        ) : (
          <p className="p-4 text-sm text-dark-5 dark:text-dark-6">No trip-only categories.</p>
        )}
      </Card>

      <Card className="p-4">
        <h3 className="text-sm font-semibold text-dark dark:text-white">Spending totals</h3>
        <label className="mt-3 flex items-start justify-between gap-4 text-sm text-dark dark:text-white">
          <span>
            {COUNT_REIMBURSABLE.label}
            <span className="block text-xs text-dark-5 dark:text-dark-6">{COUNT_REIMBURSABLE.hint}</span>
          </span>
          <SettingSwitch
            checked={countReimbursable}
            label={COUNT_REIMBURSABLE.label}
            onChange={async (checked) => {
              setCountReimbursable(checked);
              try {
                const saved = await updateAnalyticsCountReimbursable(checked);
                setCountReimbursable(saved.analyticsCountReimbursable);
              } catch (error) {
                setCountReimbursable(!checked);
                showModal("error", "Couldn't save", error instanceof Error ? error.message : "Failed to save");
              }
            }}
          />
        </label>
      </Card>

      {modal}
    </div>
  );
}
