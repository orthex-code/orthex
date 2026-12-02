"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { custom, defineChain } from "viem";
import { WagmiProvider, createConfig, injected } from "wagmi";

/** Chain id the gate expects in the SIWE message. The page never asks the wallet to switch to it. */
const ORTHEX_CHAIN_ID = Number(process.env.NEXT_PUBLIC_ORTHEX_CHAIN_ID) || 4663;

/** Minimal chain entry: wagmi needs one, but the login page makes no RPC calls from the browser. */
const orthexChain = defineChain({
  id: ORTHEX_CHAIN_ID,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [] } },
});

export const walletConfig = createConfig({
  chains: [orthexChain],
  // Only window.ethereum (MetaMask, Rabby, ...). No EIP-6963 discovery, no WalletConnect.
  connectors: [injected()],
  multiInjectedProviderDiscovery: false,
  // Signing goes through the wallet's own provider; any public RPC call would be a bug, so it fails loudly.
  transports: {
    [orthexChain.id]: custom({
      request: async () => {
        throw new Error("The login page makes no RPC calls");
      },
    }),
  },
  ssr: true,
});

export function WalletProviders({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={walletConfig}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </WagmiProvider>
  );
}
