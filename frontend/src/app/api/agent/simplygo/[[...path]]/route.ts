import { forwardAgentPath, type PathContext } from "../../forward";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /api/agent/simplygo[/...]: the SimplyGo add-on (status, cards, recent
// journeys, the switches, sign-in and its code, card links, BUS/MRT), with the
// caller's transactions:write, transactions:review or accounts:read token to
// read and accounts:write to change it.
function forward(request: Request, context: PathContext) {
  return forwardAgentPath(request, context, "simplygo", "SimplyGo is unavailable");
}

export const GET = forward;
export const POST = forward;
