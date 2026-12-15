"use client";

import { useState } from "react";
import { EyeOff, Tags } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { ManageCategoriesModal } from "@/components/settings/ManageCategoriesModal";
import { useNoticeModal } from "@/components/settings/useNoticeModal";
import {
  createCategory,
  deleteCategory,
  updateCategory,
  type Category,
} from "@/app/actions/categories";
import {
  updateAnalyticsCountReimbursable,
  updateAnalyticsExcludedCategories,
  type UserProfile,
} from "@/app/actions/user";

const PREVIEW_CHIP_LIMIT = 4;

/** Settings › Categories: the normal and trip-only categories, and what analytics leaves out. */
export function CategoriesSection({
  user,
  initialCategories,
}: {
  user: UserProfile | null;
  initialCategories: Category[];
}) {
  const [categories, setCategories] = useState<Category[]>(initialCategories);
  const [manageCategoriesOpen, setManageCategoriesOpen] = useState(false);
  const [newCategory, setNewCategory] = useState({ name: "", color: "#6366f1", icon: "" });
  const [countReimbursable, setCountReimbursable] = useState(user?.analyticsCountReimbursable ?? false);
  const [analyticsExcludedCategoryIds, setAnalyticsExcludedCategoryIds] = useState<string[]>(
    user?.analyticsExcludedCategoryIds ?? [],
  );
  const [savedAnalyticsExcludedCategoryIds, setSavedAnalyticsExcludedCategoryIds] = useState<string[]>(
    user?.analyticsExcludedCategoryIds ?? [],
  );
  const { showModal, modal } = useNoticeModal();

  const handleCategoryDelete = (categoryId: string, moveTo?: string) => {
    showModal(
      "warning",
      "Delete Category",
      moveTo ? "Move the trip entries and delete this category?" : "This will remove the category.",
      async () => {
        try {
          await deleteCategory(categoryId, moveTo);
          setCategories((prev) =>
            prev
              .filter((item) => item.id !== categoryId)
              .map((item) => (item.id === moveTo && item.tripOnly ? { ...item, inUse: true } : item)),
          );
          setAnalyticsExcludedCategoryIds((prev) => prev.filter((id) => id !== categoryId));
          setSavedAnalyticsExcludedCategoryIds((prev) => prev.filter((id) => id !== categoryId));
          showModal("success", "Category Deleted", "Category removed.");
        } catch (error) {
          showModal("error", "Delete Failed", error instanceof Error ? error.message : "Failed to delete category");
        }
      },
    );
  };

  const handleSaveAllCategories = async () => {
    try {
      await Promise.all(
        categories.map((category) => updateCategory(category.id, category.name, category.color, category.icon)),
      );
      showModal("success", "Categories Saved", "All categories updated.");
    } catch (error) {
      showModal("error", "Save Failed", error instanceof Error ? error.message : "Failed to update categories");
    }
  };

  const handleAnalyticsExclusionToggle = (categoryId: string, excluded: boolean) => {
    setAnalyticsExcludedCategoryIds((prev) => {
      if (excluded) return prev.includes(categoryId) ? prev : [...prev, categoryId];
      return prev.filter((id) => id !== categoryId);
    });
  };

  const handleSaveAnalyticsExclusions = async () => {
    try {
      const updated = await updateAnalyticsExcludedCategories(analyticsExcludedCategoryIds);
      setAnalyticsExcludedCategoryIds(updated.analyticsExcludedCategoryIds);
      setSavedAnalyticsExcludedCategoryIds(updated.analyticsExcludedCategoryIds);
      showModal("success", "Analytics Exclusions Saved", "Preferences updated.");
    } catch (error) {
      showModal("error", "Save Failed", error instanceof Error ? error.message : "Failed to save analytics exclusions");
    }
  };

  const sortIds = (ids: string[]) => [...ids].sort().join("|");
  const analyticsExclusionsDirty =
    sortIds(analyticsExcludedCategoryIds) !== sortIds(savedAnalyticsExcludedCategoryIds);
  const analyticsExclusionCategories = categories.filter((category) => !category.tripOnly);
  const excludedCategoryPreview = analyticsExclusionCategories.filter((category) =>
    analyticsExcludedCategoryIds.includes(category.id),
  );
  const categoryPreview = categories.slice(0, PREVIEW_CHIP_LIMIT);
  const categoryRemaining = Math.max(categories.length - PREVIEW_CHIP_LIMIT, 0);

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <Tags className="h-6 w-6 shrink-0 text-orange" />
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-dark dark:text-white">Categories</h3>
              <p className="text-sm text-dark-5 dark:text-dark-6 mt-1">
                Color-coded categories for analytics, and trip-only categories.
              </p>
            </div>
          </div>
          <Button variant="primary" size="sm" onClick={() => setManageCategoriesOpen(true)}>
            Manage
          </Button>
        </div>
        <div className="mt-4 flex max-h-[68px] flex-wrap gap-2 overflow-hidden text-sm text-dark-5 dark:text-dark-6">
          {categoryPreview.map((category) => (
            <span
              key={category.id}
              className="inline-flex max-w-full items-center gap-2 rounded-full border border-stroke py-1 pl-1 pr-3 dark:border-dark-3"
            >
              <CategoryIcon category={category} size={20} />
              <span className="truncate">{category.name}</span>
            </span>
          ))}
          {categories.length === 0 && <span>No categories yet.</span>}
          {categoryRemaining > 0 && (
            <span className="inline-flex items-center rounded-full border border-stroke px-3 py-1 dark:border-dark-3">
              +{categoryRemaining} more
            </span>
          )}
        </div>
      </Card>

      <Card className="p-4 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <EyeOff className="h-6 w-6 shrink-0 text-red" />
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-dark dark:text-white">Analytics Exclusions</h3>
              <p className="text-sm text-dark-5 dark:text-dark-6 mt-1">Hide selected categories from analytics.</p>
            </div>
          </div>
          <Button
            variant={analyticsExclusionsDirty ? "success" : "secondary"}
            size="sm"
            onClick={handleSaveAnalyticsExclusions}
            disabled={!analyticsExclusionsDirty}
          >
            Save
          </Button>
        </div>

        {excludedCategoryPreview.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-sm text-dark-5 dark:text-dark-6">
            <span>Excluded:</span>
            {excludedCategoryPreview.map((category) => (
              <span
                key={category.id}
                className="inline-flex max-w-full items-center gap-2 rounded-full border border-stroke px-3 py-1 dark:border-dark-3"
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: category.color }} />
                <span className="truncate">{category.name}</span>
              </span>
            ))}
          </div>
        )}

        <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {analyticsExclusionCategories.map((category) => (
            <label
              key={category.id}
              className="flex min-w-0 items-center gap-3 rounded-lg border border-stroke px-3 py-2 text-sm text-dark dark:border-dark-3 dark:text-white"
            >
              <Checkbox
                checked={analyticsExcludedCategoryIds.includes(category.id)}
                onChange={(checked) => handleAnalyticsExclusionToggle(category.id, checked)}
              />
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: category.color }} />
              <span className="truncate">{category.name}</span>
            </label>
          ))}
          {analyticsExclusionCategories.length === 0 && (
            <span className="text-sm text-dark-5 dark:text-dark-6">No categories yet.</span>
          )}
        </div>

        <label className="mt-4 flex items-start gap-3 rounded-lg border border-stroke px-3 py-2 text-sm text-dark dark:border-dark-3 dark:text-white">
          <Checkbox
            checked={countReimbursable}
            onChange={async (checked) => {
              setCountReimbursable(checked);
              try {
                const saved = await updateAnalyticsCountReimbursable(checked);
                setCountReimbursable(saved.analyticsCountReimbursable);
              } catch (error) {
                setCountReimbursable(!checked);
                showModal("error", "Error", error instanceof Error ? error.message : "Failed to save");
              }
            }}
          />
          <span>
            Count reimbursable spending as mine
            <span className="block text-xs text-dark-5 dark:text-dark-6">
              Off: what others owe you is shown apart from your spending. On: it counts until it is repaid.
            </span>
          </span>
        </label>
      </Card>

      <ManageCategoriesModal
        isOpen={manageCategoriesOpen}
        categories={categories}
        newCategory={newCategory}
        onClose={() => setManageCategoriesOpen(false)}
        onNewCategoryChange={setNewCategory}
        onAddCategory={async (tripOnly) => {
          if (!newCategory.name.trim()) return;
          try {
            const created = await createCategory(
              newCategory.name.trim(),
              newCategory.color,
              newCategory.icon || undefined,
              tripOnly,
            );
            setCategories((prev) => [...prev, created]);
            setNewCategory({ name: "", color: "#6366f1", icon: "" });
          } catch (error) {
            showModal("error", "Create Failed", error instanceof Error ? error.message : "Failed to create category");
          }
        }}
        onCategoryNameChange={(id, name) =>
          setCategories((prev) => prev.map((item) => (item.id === id ? { ...item, name } : item)))
        }
        onCategoryColorChange={(id, color) =>
          setCategories((prev) => prev.map((item) => (item.id === id ? { ...item, color } : item)))
        }
        onCategoryIconChange={(id, icon) =>
          setCategories((prev) => prev.map((item) => (item.id === id ? { ...item, icon } : item)))
        }
        onDeleteCategory={handleCategoryDelete}
        onSaveAll={handleSaveAllCategories}
      />

      {modal}
    </div>
  );
}
