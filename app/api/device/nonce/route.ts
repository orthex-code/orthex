import { gateHandlersFromEnv } from "@orthex/gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return gateHandlersFromEnv().nonce(req);
}
