import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@orthex/ui", "@orthex/gate", "@orthex/core"],
  // Built on a workstation and copied to the small VPS (it has too little memory to build): .next/standalone holds
  // server.js plus only the node_modules it needs.
  output: "standalone",
  // The login and admin pages ask for a wallet signature: never let another site frame them (clickjacking).
  async headers() {
    const noFraming = [
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      { key: "X-Frame-Options", value: "DENY" },
    ];
    return [
      { source: "/login", headers: noFraming },
      { source: "/admin", headers: noFraming },
      { source: "/api/device/:path*", headers: noFraming },
    ];
  },
};

export default nextConfig;
