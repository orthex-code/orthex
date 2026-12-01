import { erc20Abi, formatUnits, isAddress, parseUnits, type PublicClient } from "viem";

export type BalanceReader = (address: `0x${string}`) => Promise<{ raw: bigint; decimals: number }>;

/** No contract address is set yet (neither in /admin nor in ORTHEX_TOKEN_ADDRESS): the token is not live. */
export class TokenNotSetError extends Error {
  constructor() {
    super("No $ORTHEX contract address is set");
    this.name = "TokenNotSetError";
  }
}

/** `token` may be a getter: the admin can change the contract address while the server runs. */
export function viemBalanceReader(client: PublicClient, tokenOrGetter: `0x${string}` | (() => `0x${string}` | undefined)): BalanceReader {
  return async (address) => {
    const token = typeof tokenOrGetter === "function" ? tokenOrGetter() : tokenOrGetter;
    if (!token) throw new TokenNotSetError();
    const [raw, decimals] = await Promise.all([
      client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [address] }),
      client.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }),
    ]);
    return { raw, decimals };
  };
}

/** Pretends every wallet holds `wholeTokens` tokens (18 decimals). For local development only. */
export function fakeBalanceReader(wholeTokens: number): BalanceReader {
  return async () => ({ raw: parseUnits(String(wholeTokens), 18), decimals: 18 });
}

export function passesGate(b: { raw: bigint; decimals: number }, minHold: number): boolean {
  return b.raw >= parseUnits(String(minHold), b.decimals);
}

/** True when `b` is worth at least `minUsd` at `priceUsd` per token. */
export function passesUsdGate(b: { raw: bigint; decimals: number }, priceUsd: number, minUsd: number): boolean {
  // A hair of slack so float rounding never fails someone who holds exactly the minimum.
  return Number(formatUnits(b.raw, b.decimals)) * priceUsd >= minUsd * (1 - 1e-9);
}

export function isAllowlisted(address: string, allowlist: string[]): boolean {
  if (!isAddress(address, { strict: false })) return false;
  const a = address.toLowerCase();
  return allowlist.some((x) => x.trim().toLowerCase() === a);
}
