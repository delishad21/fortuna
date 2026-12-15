"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { TextInput } from "@/components/ui/TextInput";
import { ColorSelect } from "@/components/ui/ColorSelect";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { CategoryIconSelect } from "@/components/ui/CategoryIconSelect";
import { Select } from "@/components/ui/Select";
import { SettingSwitch } from "@/components/settings/SettingSwitch";
import {
  deleteCategory,
  setCategoryCountInSpending,
  updateCategory,
  type Category,
} from "@/app/actions/categories";
import { COUNT_IN_SPENDING, categoryEntryCountText, categoryMoveTargets } from "@/lib/categorySettings";

const NO_CATEGORY = "__none__";

/** Settings › Categories › one category: its look, whether it counts in spending, its entries, and Delete. */
export function CategoryPage({ category, categories }: { category: Category; categories: Category[] }) {
  const router = useRouter();
  const [draft, setDraft] = useState({ name: category.name, color: category.color, icon: category.icon });
  const [saved, setSaved] = useState(draft);
  const [counts, setCounts] = useState(category.countInSpending !== false);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [moveTo, setMoveTo] = useState("");
  const move = categoryMoveTargets(categories, category);
  const dirty = draft.name !== saved.name || draft.color !== saved.color || draft.icon !== saved.icon;

  const run = async (kind: "save" | "delete", action: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  };

  const save = () =>
    run("save", async () => {
      const updated = await updateCategory(category.id, draft.name, draft.color, draft.icon);
      const next = { name: updated.name, color: updated.color, icon: updated.icon };
      setDraft(next);
      setSaved(next);
      router.refresh();
    });

  const remove = () =>
    run("delete", async () => {
      await deleteCategory(category.id, moveTo && moveTo !== NO_CATEGORY ? moveTo : undefined);
      router.push("/settings/categories");
      router.refresh();
    });

  const toggleCounts = async (next: boolean) => {
    setCounts(next);
    setError(null);
    try {
      const updated = await setCategoryCountInSpending(category.id, next);
      setCounts(updated.countInSpending !== false);
    } catch (failure) {
      setCounts(!next);
      setError(failure instanceof Error ? failure.message : "Failed to save");
    }
  };

  const moveOptions = [
    ...move.targets.map((item) => ({
      value: item.id,
      label: item.tripOnly ? `${item.name} · Trip only` : item.name,
      color: item.color,
    })),
    ...(move.allowNone ? [{ value: NO_CATEGORY, label: "Leave them without a category" }] : []),
  ];

  return (
    <div className="flex flex-col gap-4">
      <Link href="/settings/categories" className="hidden items-center gap-1 text-sm text-primary md:inline-flex">
        <ChevronLeft className="size-4" />
        Categories
      </Link>

      <Card className="flex flex-col gap-4 p-4">
        <div className="flex items-center gap-3">
          <CategoryIcon category={{ ...draft }} size={40} />
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold text-dark dark:text-white">{saved.name}</h3>
            <p className="text-sm text-dark-5 dark:text-dark-6">
              {category.tripOnly ? "Trip only · " : ""}
              {categoryEntryCountText(category)}
            </p>
          </div>
        </div>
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
            aria-label="Category name"
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            className="flex-1"
          />
        </div>
        <div className="flex justify-end">
          <Button size="sm" onClick={save} isLoading={busy === "save"} disabled={!dirty || !draft.name.trim()}>
            Save
          </Button>
        </div>
      </Card>

      {!category.tripOnly && (
        <Card className="p-4">
          <label className="flex items-start justify-between gap-4 text-sm text-dark dark:text-white">
            <span>
              {COUNT_IN_SPENDING.label}
              <span className="block text-xs text-dark-5 dark:text-dark-6">{COUNT_IN_SPENDING.hint}</span>
            </span>
            <SettingSwitch checked={counts} onChange={toggleCounts} label={COUNT_IN_SPENDING.label} />
          </label>
        </Card>
      )}

      {error && <p className="text-sm text-red">{error}</p>}

      <Card className="flex flex-col gap-3 p-4">
        {!deleting ? (
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-dark-5 dark:text-dark-6">
              {move.needsChoice ? "Deleting asks where its entries should go." : "Nothing uses this category."}
            </p>
            <Button variant="secondary" size="sm" onClick={() => setDeleting(true)}>
              Delete category
            </Button>
          </div>
        ) : (
          <>
            <p className="text-sm text-dark dark:text-white">
              {move.needsChoice
                ? `Delete ${saved.name}? Choose where its ${categoryEntryCountText(category)} should go.`
                : `Delete ${saved.name}? Nothing uses it.`}
            </p>
            {move.needsChoice && (
              <Select
                value={moveTo}
                options={moveOptions}
                onChange={setMoveTo}
                placeholder="Move entries to…"
                label="Move entries to"
              />
            )}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={() => setDeleting(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={remove}
                isLoading={busy === "delete"}
                disabled={move.needsChoice && !moveTo}
              >
                {move.needsChoice && moveTo && moveTo !== NO_CATEGORY ? "Move and delete" : "Delete"}
              </Button>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
