import { forwardAgentPath, type PathContext } from "../../forward";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function forward(request: Request, context: PathContext) {
  return forwardAgentPath(request, context, "reimbursables", "Reimbursables service is unavailable");
}

export const GET = forward;
export const POST = forward;
