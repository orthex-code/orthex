import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exportSPKI, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist/cli.js");
const WALLET = "0x1234567890abcdef1234567890abcdef1234abcd";
/** The CLI under test trusts PUBLIC_KEY (ORTHEX_GATE_PUBLIC_KEY); TOKEN is signed with it, FOREIGN_TOKEN is not. */
let PUBLIC_KEY: string;
let TOKEN: string;
let FOREIGN_TOKEN: string;
/** The token the fake site hands out on approval. */
let issued: string;

const sign = (key: CryptoKey) =>
  new SignJWT({})
    .setProtectedHeader({ alg: "ES256" })
    .setIssuer("orthex-gate")
    .setAudience("orthex-cli")
    .setSubject(WALLET)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(key);

let home: string;
let server: http.Server;
let site: string;
let outcome: "approved" | "denied";
/** Polls answered "pending" before the outcome. */
let pendingPolls: number;

beforeAll(async () => {
  if (!fs.existsSync(CLI)) throw new Error(`Build the CLI first (npm run build -w orthex-code): ${CLI} is missing`);
  const pair = await generateKeyPair("ES256", { extractable: true });
  PUBLIC_KEY = await exportSPKI(pair.publicKey);
  TOKEN = await sign(pair.privateKey);
  FOREIGN_TOKEN = await sign((await generateKeyPair("ES256")).privateKey);
});

beforeEach(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-login-home-"));
  outcome = "approved";
  pendingPolls = 1;
  issued = TOKEN;
  let polls = 0;
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += String(d)));
    req.on("end", () => {
      const send = (v: unknown) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(v));
      };
      if (req.method !== "POST" || req.headers["content-type"] !== "application/json") {
        res.writeHead(415).end();
      } else if (req.url === "/api/device/start") {
        send({ code: "WXYZ-4325", pollToken: "pt", url: "file:///etc/passwd", expiresIn: 600, interval: 1 });
      } else if (req.url === "/api/device/poll" && JSON.parse(body).pollToken === "pt") {
        polls++;
        if (polls <= pendingPolls) send({ status: "pending" });
        else if (outcome === "approved") send({ status: "approved", token: issued });
        else send({ status: "denied", reason: "Hold more tokens to log in." });
      } else {
        res.writeHead(404).end();
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  fs.rmSync(home, { recursive: true, force: true });
});

function login(args: string[] = ["login", "--no-open"]) {
  const env: NodeJS.ProcessEnv = { ...process.env, ORTHEX_HOME: home, ORTHEX_SITE_URL: site, ORTHEX_GATE_PUBLIC_KEY: PUBLIC_KEY };
  const child = spawn(process.execPath, [CLI, ...args], { env, stdio: "pipe" });
  let stdout = "";
  let stderr = "";
  child.stdout!.on("data", (d) => (stdout += String(d)));
  child.stderr!.on("data", (d) => (stderr += String(d)));
  child.stdin!.end();
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) =>
    child.on("close", (code) => resolve({ code, stdout, stderr })),
  );
}

describe("orthex login", () => {
  it("shows the code, logs in and stores the token without printing it", async () => {
    const r = await login();
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(`Open ${site}/login?code=WXYZ-4325 and sign with your wallet.`);
    expect(r.stdout).not.toContain("file://");
    expect(r.stdout).toContain("Code: WXYZ-4325");
    expect(r.stdout).toContain("Waiting for the wallet signature… (Ctrl+C to cancel)");
    expect(r.stdout).toContain("Logged in as 0x12…abcd.");
    expect(r.stdout + r.stderr).not.toContain(TOKEN);
    expect(JSON.parse(fs.readFileSync(path.join(home, "auth.json"), "utf8"))).toEqual({ token: TOKEN });
  }, 20000);

  it("exits 0 when the first poll is already approved (two requests in all)", async () => {
    // Regression: on Windows, Node 26 aborted in libuv (async.c assertion) when process.exit ran right after
    // exactly two fetch calls, so a fast approval crashed instead of exiting 0.
    pendingPolls = 0;
    const r = await login();
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Logged in as 0x12…abcd.");
  }, 20000);

  it("exits 1 with the reason on stderr when denied", async () => {
    outcome = "denied";
    const r = await login();
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Hold more tokens to log in.");
    expect(fs.existsSync(path.join(home, "auth.json"))).toBe(false);
  }, 20000);

  it("exits 1 and keeps the existing auth.json when the site's token does not match the gate key", async () => {
    const file = path.join(home, "auth.json");
    fs.writeFileSync(file, JSON.stringify({ token: "previous-good-token" }));
    issued = FOREIGN_TOKEN;
    const r = await login();
    expect(r.code).toBe(1);
    expect(r.stdout).not.toContain("Logged in");
    expect(r.stderr).toContain("The site's login token does not match this Orthex build's gate key.");
    expect(r.stdout + r.stderr).not.toContain(FOREIGN_TOKEN);
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ token: "previous-good-token" });
  }, 20000);

  it("exits 1 when the site is unreachable", async () => {
    await new Promise<void>((r) => server.close(() => r()));
    server = http.createServer();
    const r = await login();
    expect(r.code).toBe(1);
    expect(r.stderr).toContain(`Could not reach ${site}.`);
  }, 20000);
});
