import type { Metadata, Viewport } from "next";
import { preload } from "react-dom";

const TITLE = "Orthex Terminal — web preview";
const DESCRIPTION =
  "Web preview of the Orthex CRT terminal: a bring-your-own-key AI coding agent that runs in your project folder.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    type: "website",
    siteName: "Orthex",
    title: TITLE,
    description: DESCRIPTION,
  },
  twitter: {
    card: "summary",
    title: TITLE,
    description: DESCRIPTION,
  },
};

export const viewport: Viewport = {
  themeColor: "#1f1e1d",
  viewportFit: "cover",
};

/* Terminal-only font: VT323 by Peter Hull (SIL OFL), registered as family "Terminal" for the canvas atlases. */
const FONT_FACE = `@font-face{font-family:'Terminal';src:url(/fonts/terminal/Terminal-VT323.woff2) format('woff2');font-weight:400;font-display:swap}`;

export default function TerminalLayout({ children }: { children: React.ReactNode }) {
  preload("/fonts/terminal/Terminal-VT323.woff2", { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  return (
    <>
      <style>{FONT_FACE}</style>
      {children}
    </>
  );
}
