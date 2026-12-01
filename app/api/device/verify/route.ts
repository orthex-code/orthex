import { gateHandlersFromEnv } from "@orthex/gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(req: Request) {
  return gateHandlersFromEnv().verify(req);
}
