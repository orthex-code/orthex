import type { Metadata } from "next";
import { DocsPage as Whitepaper } from "@/components/ox/pages";
import "../ox/ox.css";
import "../ox/extra.css";

export const metadata: Metadata = {
  title: "Orthex whitepaper",
  description:
    "How Orthex works: a bring-your-own-key coding agent that runs on your machine, holder access with one wallet signature, the $ORTHEX token, security and status.",
};

/** The contract address is read live from /api/site (it can change in /admin at any time). */
export default function DocsPage() {
  return <Whitepaper />;
}
