"use client";

import { useState } from "react";
import { Tags, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { TextInput } from "@/components/ui/TextInput";
import { ColorSelect } from "@/components/ui/ColorSelect";
import { CategoryIconSelect } from "@/components/ui/CategoryIconSelect";
import type { Category } from "@/app/actions/categories";

interface ManageCategoriesModalProps {
  isOpen: boolean;
  categories: Category[];
  newCategory: { name: string; color: string; icon: string };
  onClose: () => void;
  onNewCategoryChange: (next: { name: string; color: string; icon: string }) => void;
  onAddCategory: (tripOnly: boolean) => void | Promise<void>;
  onCategoryNameChange: (id: string, name: string) => void;
  onCategoryColorChange: (id: string, color: string) => void;
  onCategoryIconChange: (id: string, icon: string) => void;
  onDeleteCategory: (id: string, moveTo?: string) => void;
  onSaveAll: () => void | Promise<void>;
}

export function ManageCategoriesModal({
  isOpen,
  categories,
  newCategory,
  onClose,
  onNewCategoryChange,
  onAddCategory,
  onCategoryNameChange,
  onCategoryColorChange,
  onCategoryIconChange,
  onDeleteCategory,
  onSaveAll,
}: ManageCategoriesModalProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [tripOnly, setTripOnly] = useState(false);
  const [moving, setMoving] = useState("");
  const [target, setTarget] = useState("");
  if (!isOpen) return null;
  const visible = categories.filter((category) => Boolean(category.tripOnly) === tripOnly);

  return (
    <div className="fixed inset-0 bg-black/50 dark:bg-black/70 flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-dark-2 rounded-lg shadow-[var(--shadow-card-2)] w-full max-w-3xl max-h-[94vh] overflow-auto">
        <div className="p-6 border-b border-stroke dark:border-dark-3">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-orange-light-3 dark:bg-orange-dark-2/60 text-orange flex items-center justify-center">
              <Tags className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-dark dark:text-white">
                Manage Categories
              </h2>
              <p className="text-sm text-dark-5 dark:text-dark-6 mt-0.5">
                Regular categories also appear on trips. Trip-only categories stay off the main ledger.
              </p>
            </div>
          </div>
        </div>

        <div className="p-6 space-y-4">
          <div className="flex gap-2">
            {[false, true].map((scope) => (
              <Button key={String(scope)} size="sm" variant={scope === tripOnly ? "primary" : "secondary"}
                onClick={() => { setTripOnly(scope); setMoving(""); setShowAddForm(false); }}>
                {scope ? "Trip only" : "Regular"}
              </Button>
            ))}
          </div>
          {moving && visible.some((item) => item.id === moving) && (
            <div className="space-y-2 rounded-lg border border-stroke p-3 dark:border-dark-3">
              <label className="block text-sm">
                Move entries from {categories.find((item) => item.id === moving)?.name} to
                <select className="mt-1 w-full rounded border p-2 dark:bg-dark-2" value={target} onChange={(event) => setTarget(event.target.value)}>
                  <option value="">Choose a category</option>
                  {categories.filter((item) => item.id !== moving).map((item) => (
                    <option key={item.id} value={item.id}>{item.name}{item.tripOnly ? " · Trip only" : ""}</option>
                  ))}
                </select>
              </label>
              <Button size="sm" variant="secondary" onClick={() => setMoving("")}>Cancel</Button>
              <Button size="sm" disabled={!target} onClick={() => onDeleteCategory(moving, target)}>Move and delete</Button>
            </div>
          )}
          {showAddForm ? (
            <div className="rounded-lg border border-stroke dark:border-dark-3 p-4">
              <div className="grid gap-4">
                <div className="grid gap-2">
                  <label className="text-xs font-semibold uppercase tracking-wide text-dark-5 dark:text-dark-6">
                    New category
                  </label>
                  <div className="flex items-center gap-3">
                    <ColorSelect
                      value={newCategory.color}
                      onChange={(color) =>
                        onNewCategoryChange({ ...newCategory, color })
                      }
                    />
                    <CategoryIconSelect
                      value={newCategory.icon}
                      name={newCategory.name}
                      color={newCategory.color}
                      onChange={(icon) =>
                        onNewCategoryChange({ ...newCategory, icon })
                      }
                    />
                    <TextInput
                      value={newCategory.name}
                      onChange={(e) =>
                        onNewCategoryChange({
                          ...newCategory,
                          name: e.target.value,
                        })
                      }
                      placeholder="e.g., Groceries"
                      className="flex-1"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setShowAddForm(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<Plus className="h-4 w-4" />}
                    onClick={() => onAddCategory(tripOnly)}
                  >
                    Add Category
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex justify-end">
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus className="h-4 w-4" />}
                onClick={() => setShowAddForm(true)}
              >
                Add Category
              </Button>
            </div>
          )}

          <div className="space-y-3 max-h-[55vh] overflow-auto pr-2">
            {visible.map((category) => (
              <div key={category.id} className="flex items-center gap-3">
                <ColorSelect
                  value={category.color}
                  onChange={(color) => onCategoryColorChange(category.id, color)}
                />
                <CategoryIconSelect
                  value={category.icon}
                  name={category.name}
                  color={category.color}
                  onChange={(icon) => onCategoryIconChange(category.id, icon)}
                />
                <div className="flex-1 min-w-0">
                  <TextInput
                    value={category.name}
                    onChange={(e) =>
                      onCategoryNameChange(category.id, e.target.value)
                    }
                    className="w-full"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!category.inUse) return onDeleteCategory(category.id);
                    setMoving(category.id);
                    setTarget("");
                  }}
                  className="h-9 w-9 rounded-lg border border-stroke dark:border-dark-3 text-red hover:border-red hover:text-red-light disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center"
                  title="Delete category"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
            {visible.length === 0 && (
              <div className="text-sm text-dark-5 dark:text-dark-6">
                No categories yet.
              </div>
            )}
          </div>
        </div>

        <div className="p-6 border-t border-stroke dark:border-dark-3 flex items-center justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button variant="primary" onClick={onSaveAll}>
            Save Changes
          </Button>
        </div>
      </div>
    </div>
  );
}
