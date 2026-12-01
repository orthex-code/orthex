import { siteUrl, startDeviceLogin } from "@orthex/core";
import open from "open";

/** `0x1234567890abcdef…1234abcd` becomes `0x12…abcd` (first 4 and last 4 characters). */
function shortWallet(w: string): string {
  return w.length > 8 ? `${w.slice(0, 4)}…${w.slice(-4)}` : w;
}

export async function runLogin(
  cmd: { open: boolean },
  io: { stdout: NodeJS.WritableStream; stderr?: NodeJS.WritableStream },
): Promise<number> {
  const { stdout } = io;
  const stderr = io.stderr ?? process.stderr;
  const ac = new AbortController();
  const onSigint = (): void => ac.abort();
  process.once("SIGINT", onSigint);
  try {
    const result = await startDeviceLogin({
      site: siteUrl(),
      signal: ac.signal,
      onCode: ({ code, url }) => {
        stdout.write(`Open ${url} and sign with your wallet.\nCode: ${code}\n`);
        if (cmd.open) {
          open(url).catch(() => stdout.write("Could not open a browser. Open the address above yourself.\n"));
        }
        stdout.write("Waiting for the wallet signature… (Ctrl+C to cancel)\n");
      },
    });
    if (result.ok) {
      stdout.write(`Logged in as ${shortWallet(result.wallet)}.\n`);
      return 0;
    }
    stderr.write(`${result.reason}\n`);
    return 1;
  } finally {
    process.off("SIGINT", onSigint);
  }
}
