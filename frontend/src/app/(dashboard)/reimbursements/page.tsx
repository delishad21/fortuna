import { getCategories } from "@/app/actions/categories";
import { getOutstandingReimbursements } from "@/app/actions/reimbursables";
import { ReimbursementsClient } from "@/components/reimbursables/ReimbursementsClient";

export default async function ReimbursementsPage() {
  const [initial, categories] = await Promise.all([
    getOutstandingReimbursements({ items: "all" }),
    getCategories({ scope: "main" }),
  ]);
  return <ReimbursementsClient initial={initial} categories={categories} />;
}
