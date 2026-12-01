import { sandboxHandlersFromEnv } from "@orthex/gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Whether /terminal should offer GO LIVE. */
export function GET() {
  return Response.json({ enabled: sandboxHandlersFromEnv().enabled }, { headers: { "cache-control": "no-store" } });
}

export function POST(req: Request) {
  return sandboxHandlersFromEnv().create(req);
}

export function DELETE(req: Request) {
  return sandboxHandlersFromEnv().end(req);
}
