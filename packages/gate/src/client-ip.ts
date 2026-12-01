/*
 * Client IP for per-IP limits (ported from newbrand). A client can send any header it likes, so a header is
 * trusted only when the deploy says the proxy in front sets it:
 *   TRUST_CF_IP=true    origin only accepts Cloudflare traffic, use CF-Connecting-IP
 *   TRUST_PROXY_IP=true nginx sets X-Real-IP from the connection
 * With neither, every visitor shares the "unknown" bucket.
 */
export function clientIp(h: Headers, env: Record<string, string | undefined> = process.env): string {
  if (env.TRUST_CF_IP === "true") {
    const cf = h.get("cf-connecting-ip")?.trim();
    if (cf) return cf;
  }
  if (env.TRUST_PROXY_IP === "true") {
    const real = h.get("x-real-ip")?.trim();
    if (real) return real;
  }
  return "unknown";
}
