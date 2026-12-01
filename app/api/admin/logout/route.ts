import { adminHandlersFromEnv } from "@orthex/gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(req: Request) {
  return adminHandlersFromEnv().logout(req);
}
