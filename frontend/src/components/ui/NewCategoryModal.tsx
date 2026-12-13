"use client";

import { createCategory, type Category } from "@/app/actions/categories";
import { AddCategoryModal } from "./AddCategoryModal";

/**
 * AddCategoryModal that saves the category. A screen opens it from a category
 * picker's "New category" button and gets the saved category back, to add to
 * its list and usually to set on the row the button was pressed from.
 */
export function NewCategoryModal({
  isOpen,
  tripOnly,
  onClose,
  onCreated,
  onError,
}: {
  isOpen: boolean;
  tripOnly?: boolean;
  onClose: () => void;
  onCreated: (category: Category) => void | Promise<void>;
  onError: (message: string) => void;
}) {
  return (
    <AddCategoryModal
      isOpen={isOpen}
      tripOnly={tripOnly}
      onClose={onClose}
      onAdd={(name, color) => {
        createCategory(name, color, undefined, tripOnly)
          .then(onCreated)
          .catch((error) =>
            onError(
              !(error instanceof Error)
                ? "Could not create the category"
                : /unique constraint/i.test(error.message)
                  ? `A category called “${name}” already exists.`
                  : error.message,
            ),
          );
      }}
    />
  );
}

/** The list with the new category added, or its existing entry replaced. */
export function withCategory<T extends { id: string }>(categories: T[], category: T): T[] {
  return [...categories.filter((item) => item.id !== category.id), category];
}
