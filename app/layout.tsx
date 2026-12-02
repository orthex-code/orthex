import type { Metadata, Viewport } from "next";
import { Doto, Roboto_Flex } from "next/font/google";
import "./globals.css";

// Doto (dot-matrix display) with the ROND axis so `"ROND" 100` works.
const doto = Doto({
  subsets: ["latin"],
  axes: ["ROND"],
  variable: "--font-doto",
  display: "swap",
});

const robotoFlex = Roboto_Flex({
  subsets: ["latin"],
  variable: "--font-roboto-flex",
  display: "swap",
});

const TITLE = "Orthex ($ORTHEX) — the orange terminal coding agent, with your own model key";
const DESCRIPTION =
  "A coding agent that reads, edits and tests your project with your own model key. Free web demo; holders get the CLI, the desktop app and MCP.";

// Favicon comes from the app/icon.svg file convention (the Orthex hexagon mark), on every route.
export const metadata: Metadata = {
  metadataBase: new URL("https://orthex.xyz"),
  title: TITLE,
  description: DESCRIPTION,
  applicationName: "Orthex",
  openGraph: {
    type: "website",
    url: "/",
    siteName: "Orthex ($ORTHEX)",
    title: TITLE,
    description: DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
  },
};

export const viewport: Viewport = {
  themeColor: "#f2f3f1",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${doto.variable} ${robotoFlex.variable}`} suppressHydrationWarning>
      <head>
        {/* Runs first: keeps browser extensions' attributes and errors from breaking hydration or the error overlay. */}
        <script dangerouslySetInnerHTML={{ __html: STRIP_EXTENSION_ATTRS }} />
      </head>
      <body className="antialiased" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}

/**
 * Some browser extensions (Bitdefender's "bis_skin_checked" / "bis_register", Grammarly, ...) add attributes to the
 * page's elements before React hydrates, which React reports as a hydration mismatch. This strips them as they
 * appear, until the page has settled.
 */
const STRIP_EXTENSION_ATTRS = `(function(){
  // Errors thrown by browser extensions' own scripts (chrome-extension://, moz-extension://, safari-web-extension://)
  // are not the site's: stop them here, first in line, so they never reach the dev overlay or error reporting.
  var EXT=["chrome-extension:","moz-extension:","safari-web-extension:"];
  function fromExt(e){var s=(e&&(e.filename||""))+" "+((e&&e.error&&e.error.stack)||"")+" "+((e&&e.reason&&e.reason.stack)||"");for(var i=0;i<EXT.length;i++)if(s.indexOf(EXT[i])>=0)return true;return false;}
  addEventListener("error",function(e){if(fromExt(e)){e.stopImmediatePropagation();e.preventDefault();}},true);
  addEventListener("unhandledrejection",function(e){if(fromExt(e)){e.stopImmediatePropagation();e.preventDefault();}},true);
  var A=/^(bis_skin_checked|bis_register|bis_size|bis_id|__processed_|data-gr-|data-new-gr-|data-lt-installed|cz-shortcut-listen)/;
  function clean(el){if(!el||!el.attributes)return;for(var i=el.attributes.length-1;i>=0;i--){var n=el.attributes[i].name;if(A.test(n))el.removeAttribute(n);}}
  var mo=new MutationObserver(function(ms){for(var i=0;i<ms.length;i++){var m=ms[i];if(m.type==="attributes")clean(m.target);else for(var j=0;j<m.addedNodes.length;j++){var e=m.addedNodes[j];if(e.nodeType===1){clean(e);var all=e.getElementsByTagName("*");for(var k=0;k<all.length;k++)clean(all[k]);}}}});
  mo.observe(document.documentElement,{subtree:true,childList:true,attributes:true});
  addEventListener("load",function(){setTimeout(function(){mo.disconnect();},4000);});
})();`;
