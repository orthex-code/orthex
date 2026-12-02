/*
 * $ORTHEX price in USD for the dollar minimum. DexScreener first (the most liquid pair where $ORTHEX is the base
 * token), GeckoTerminal as the fallback; both are free and keyless. Cached for a minute per token.
 * A thin pool can be pushed around, so the minimum is a convenience, not a security boundary (like the gate).
 */
export type PriceReader = () => Promise<number | null>;

/** DexScreener and GeckoTerminal both call Robinhood Chain "robinhood". */
const DEFAULT_CHAIN_SLUG = "robinhood";
const CACHE_MS = 60_000;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

async function getJson(fetchFn: Fetch, url: string): Promise<unknown> {
  const res = await fetchFn(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const positive = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

export function priceFromDexScreener(json: unknown, token: string): number | null {
  const pairs = (Array.isArray(json) ? json : ((json as { pairs?: unknown[] } | null)?.pairs ?? [])) as {
    baseToken?: { address?: string };
    priceUsd?: unknown;
    liquidity?: { usd?: unknown };
  }[];
  let best: { price: number; liq: number } | null = null;
  for (const p of pairs) {
    if (p.baseToken?.address?.toLowerCase() !== token) continue;
    const price = positive(p.priceUsd);
    const liq = positive(p.liquidity?.usd) ?? 0;
    if (price !== null && (!best || liq > best.liq)) best = { price, liq };
  }
  return best?.price ?? null;
}

export function priceFromGeckoTerminal(json: unknown, token: string): number | null {
  const prices = (json as { data?: { attributes?: { token_prices?: Record<string, unknown> } } } | null)?.data?.attributes
    ?.token_prices;
  if (!prices) return null;
  for (const [k, v] of Object.entries(prices)) if (k.toLowerCase() === token) return positive(v);
  return null;
}

/** Reads the price of whatever token `token()` names right now (the admin can change it). */
export function dexPriceReader(o: {
  token: () => string | undefined;
  chainSlug?: string;
  fetchFn?: Fetch;
  now?: () => number;
}): PriceReader {
  const slug = o.chainSlug ?? DEFAULT_CHAIN_SLUG;
  const fetchFn = o.fetchFn ?? fetch;
  const now = o.now ?? Date.now;
  let cache: { token: string; price: number; at: number } | null = null;
  return async () => {
    const token = o.token()?.toLowerCase();
    if (!token) return null;
    if (cache && cache.token === token && now() - cache.at < CACHE_MS) return cache.price;
    let price: number | null = null;
    try {
      price = priceFromDexScreener(await getJson(fetchFn, `https://api.dexscreener.com/tokens/v1/${slug}/${token}`), token);
    } catch {
      /* fall back below */
    }
    if (price === null) {
      try {
        price = priceFromGeckoTerminal(
          await getJson(fetchFn, `https://api.geckoterminal.com/api/v2/simple/networks/${slug}/token_price/${token}`),
          token,
        );
      } catch {
        /* no price */
      }
    }
    if (price !== null) cache = { token, price, at: now() };
    return price;
  };
}

/** Development only. */
export function fakePriceReader(usd: number): PriceReader {
  return async () => usd;
}
