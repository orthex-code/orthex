import { publicSiteInfo } from "@orthex/gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Contract address and access rule for the public pages. */
export function GET() {
  return Response.json(publicSiteInfo(), { headers: { "cache-control": "no-store" } });
}
