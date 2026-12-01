import type { Metadata, Viewport } from "next";
import { LoginClient } from "./login-client";
import { WalletProviders } from "./wallet";
import "../ox/ox.css";
import "../ox/extra.css";

const TITLE = "Orthex — Log in";
const DESCRIPTION = "Connect your wallet and sign to log in to the Orthex CLI.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  applicationName: "Orthex",
  robots: { index: false, follow: false },
  openGraph: { type: "website", siteName: "Orthex", title: TITLE, description: DESCRIPTION },
  twitter: { card: "summary", title: TITLE, description: DESCRIPTION },
};

export const viewport: Viewport = {
  themeColor: "#262624",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ code?: string | string[] }> }) {
  const { code } = await searchParams;
  return (
    <WalletProviders>
      <LoginClient initialCode={typeof code === "string" ? code.slice(0, 16) : ""} />
    </WalletProviders>
  );
}
