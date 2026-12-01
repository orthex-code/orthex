import { importPKCS8, SignJWT } from "jose";

export const JWT_ISSUER = "orthex-gate";
export const JWT_AUDIENCE = "orthex-cli";
export const JWT_TTL_SECONDS = 86400;

/** Issues the 24 h ES256 session token. `now` is in seconds. */
export async function issueToken(o: {
  privateKeyPem: string;
  wallet: string;
  chainId: number;
  minHold: number;
  now?: number;
}): Promise<string> {
  const key = await importPKCS8(o.privateKeyPem, "ES256");
  const iat = o.now ?? Math.floor(Date.now() / 1000);
  return new SignJWT({ chain: o.chainId, min: o.minHold })
    .setProtectedHeader({ alg: "ES256" })
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setSubject(o.wallet.toLowerCase())
    .setIssuedAt(iat)
    .setExpirationTime(iat + JWT_TTL_SECONDS)
    .sign(key);
}
