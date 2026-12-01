import type { Metadata, Viewport } from "next";
import { WalletProviders } from "../login/wallet";
import { AdminClient } from "./admin-client";
import "../ox/ox.css";
import "../ox/extra.css";

export const metadata: Metadata = {
  title: "Orthex — Admin",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#262624",
};

export default function AdminPage() {
  return (
    <WalletProviders>
      <AdminClient />
    </WalletProviders>
  );
}
