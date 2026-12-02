import { isAddress } from "viem";

export interface GateSettings {
  chainId: number;
  rpcUrl?: string;
  tokenAddress?: `0x${string}`;
  /** Whole tokens; used only when minHoldUsd is not set. */
  minHold: number;
  /** Minimum value in US dollars (default 10), priced from the DEX. Set ORTHEX_MIN_HOLD alone to use a token count. */
  minHoldUsd?: number;
  allowlist: string[];
  appDomain?: string;
  privateKeyPem?: string;
  fakeBalance?: number;
  /** Development only: pretend $ORTHEX trades at this USD price. */
  fakePrice?: number;
  production: boolean;
}

/** Robinhood Chain mainnet; the testnet is 46630 (set ORTHEX_CHAIN_ID). */
const DEFAULT_CHAIN_ID = 4663;
const DEFAULT_MIN_HOLD_USD = 10;
const DEFAULT_MIN_HOLD = 25000;

/** Whole tokens only: plain digits, no sign, decimal point or exponent, so parseUnits never throws. */
function wholeNumber(raw: string | undefined): number | undefined {
  const t = raw?.trim();
  if (!t || !/^\d{1,15}$/.test(t)) return undefined;
  return Number(t);
}

/** A positive dollar amount like "10" or "2.5". */
function dollars(raw: string | undefined): number | undefined {
  const t = raw?.trim();
  if (!t || !/^\d{1,9}(\.\d{1,12})?$/.test(t)) return undefined;
  const n = Number(t);
  return n > 0 ? n : undefined;
}

function nonEmpty(raw: string | undefined): string | undefined {
  const t = raw?.trim();
  return t ? t : undefined;
}

export function readSettings(env: NodeJS.ProcessEnv): GateSettings {
  const production = env.NODE_ENV === "production";
  const chain = wholeNumber(env.ORTHEX_CHAIN_ID);
  if (production && nonEmpty(env.ORTHEX_CHAIN_ID) !== undefined && !chain) {
    throw new Error("ORTHEX_CHAIN_ID is invalid");
  }
  const token = nonEmpty(env.ORTHEX_TOKEN_ADDRESS);
  const pem = nonEmpty(env.ORTHEX_GATE_PRIVATE_KEY);
  const fake = production ? undefined : wholeNumber(env.ORTHEX_GATE_FAKE_BALANCE);
  return {
    chainId: chain ? chain : DEFAULT_CHAIN_ID,
    rpcUrl: nonEmpty(env.ORTHEX_RPC_URL),
    tokenAddress: token && isAddress(token, { strict: false }) ? (token.toLowerCase() as `0x${string}`) : undefined,
    minHold: wholeNumber(env.ORTHEX_MIN_HOLD) || DEFAULT_MIN_HOLD,
    minHoldUsd: dollars(env.ORTHEX_MIN_HOLD_USD) ?? (nonEmpty(env.ORTHEX_MIN_HOLD) ? undefined : DEFAULT_MIN_HOLD_USD),
    allowlist: (env.GATE_ALLOWLIST ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => isAddress(s, { strict: false })),
    appDomain: nonEmpty(env.APP_DOMAIN),
    privateKeyPem: pem?.replace(/\\n/g, "\n"),
    fakeBalance: fake,
    fakePrice: production ? undefined : dollars(env.ORTHEX_GATE_FAKE_PRICE),
    production,
  };
}
