import type { Metadata } from "next";
import { InstallPage as InstallGuide } from "@/components/ox/pages";
import "../ox/ox.css";
import "../ox/extra.css";

export const metadata: Metadata = {
  title: "Install Orthex: CLI, MCP and desktop",
  description: "Install Orthex as a CLI with npm, add it to Claude Code, Cursor or Claude Desktop over MCP, or download the Windows app.",
};

export default function InstallPage() {
  return <InstallGuide />;
}
