import { adminHandlersFromEnv } from "@orthex/gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return adminHandlersFromEnv().getSettings(req);
}

export function PUT(req: Request) {
  return adminHandlersFromEnv().putSettings(req);
}
