import { forwardAgentPath, type PathContext } from "../../forward";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /api/agent/email[/...]: Fortuna's bank email reader (status, newest entries,
// pause, check now, templates, ignored senders), with the caller's
// transactions:write, transactions:review or accounts:read token to read and
// accounts:write to change it.
function forward(request: Request, context: PathContext) {
  return forwardAgentPath(request, context, "email", "Email reader is unavailable");
}

export const GET = forward;
export const POST = forward;
