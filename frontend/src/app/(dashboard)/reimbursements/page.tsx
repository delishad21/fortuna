import { getOutstandingReimbursements } from "@/app/actions/reimbursables";
import { ReimbursementsClient } from "@/components/reimbursables/ReimbursementsClient";

export default async function ReimbursementsPage() {
  return <ReimbursementsClient initial={await getOutstandingReimbursements()} />;
}
