/** Staged import rows, as the web and mobile reviews edit them. */

/**
 * A row's payload with a category just created for it. As picking a category
 * in the table does, an internal or reimbursement marking gives way to it.
 */
export function withNewCategory(payload: Record<string, any> | undefined, categoryId: string) {
  const current = payload || {};
  const clearsLinkage = current.linkage && current.linkage.type !== "reimbursed";
  return {
    ...current,
    categoryId,
    ...(clearsLinkage ? { linkage: null } : {}),
  };
}
