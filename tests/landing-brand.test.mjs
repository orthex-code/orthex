// Brand check for the website (landing, layout, metadata, icons).
// Run: npm run test:brand (part of the root `npm test`).
//
// Comment rule: block comments (/* ... */, including JSX {/* ... */}) and
// whole-line // comments are removed before checking, so a comment may cite
// where code came from. Everything else (strings, JSX text, identifiers,
// SVG markup, CSS) counts as user-facing and must not name the old brand.
//
// Optional: ORTHEX_BRAND_HTML=<file> also checks a saved, server-rendered
// HTML of "/" (for example from a scratch `next start`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIRS = ["app", "components", "lib/landing"];
const EXT = /\.(ts|tsx|css|svg)$/;

// Previous working names, spelled from parts so this file does not contain them itself.
const OLD_NAMES = ["fres" + "co", "ar" + "dor", "ni" + "xie"];
const OLD_BRAND = new RegExp([...OLD_NAMES, "\\$FRSC"].join("|"), "i");
// Words from the old DEX-scanner concept that must not come back into the site copy.
const OLD_CONCEPT = /scanner|honeypot|x-ray|swap plan|night desk/i;
// up = #7CC4FF, down = #FF8466; never green or red.
const GREEN_RED = /#0f0\b|#00ff\w*|#f00\b|#ff0000|\bgreen\b|\b(?:text|bg|border|fill|stroke|from|to|via)-(?:green|red|emerald|lime)-\d/i;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (EXT.test(name)) out.push(p);
  }
  return out;
}

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .join("\n");
}

const files = DIRS.flatMap((d) => walk(join(ROOT, d))).map((path) => ({
  rel: relative(ROOT, path).replace(/\\/g, "/"),
  code: stripComments(readFileSync(path, "utf8")),
}));

function offenders(re) {
  const hits = [];
  for (const f of files) {
    f.code.split("\n").forEach((line, i) => {
      if (re.test(line)) hits.push(`${f.rel}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  return hits;
}

test("no Fresco, $FRSC or Ardor outside comments in app/, components/, lib/landing/", () => {
  assert.deepEqual(offenders(OLD_BRAND), []);
});

test("no old-concept words (scanner, honeypot, X-Ray, swap plan, night desk)", () => {
  assert.deepEqual(offenders(OLD_CONCEPT), []);
});

test("works-with marquee lists only model providers and MCP hosts", () => {
  const copy = files.find((f) => f.rel === "lib/landing/content.ts").code;
  const list = copy.match(/export const WORKS_WITH = \[([\s\S]*?)\]/)?.[1] ?? "";
  assert.ok(list, "WORKS_WITH not found");
  assert.ok(!/ROBINHOOD|CHAIN/i.test(list), "the token chain is not a model or a host: keep it out of WORKS_WITH");
});

test("landing copy names Orthex and $ORTHEX", () => {
  const copy = files.find((f) => f.rel === "lib/landing/content.ts").code;
  assert.ok(copy.includes('name: "Orthex"'), "BRAND.name is not Orthex");
  assert.ok(copy.includes('ticker: "$ORTHEX"'), "BRAND.ticker is not $ORTHEX");
});

test("no green or red colours", () => {
  assert.deepEqual(offenders(GREEN_RED), []);
});

test("Orthex mark: favicon is the terracotta wheel and the landing mark file matches it", () => {
  const icon = readFileSync(join(ROOT, "app/icon.svg"), "utf8");
  assert.ok(/#E08A66/i.test(icon) && /#B4552D/i.test(icon), "app/icon.svg is not in the hero's terracotta");
  const notch = icon.match(/<path d="(M[^"]+Z)"/)?.[1];
  assert.ok(notch && /<mask /.test(icon), "app/icon.svg has no wheel mask");
  const mark = readFileSync(join(ROOT, "public/images/landing/orthex-mark.svg"), "utf8");
  assert.equal(mark.replace(/width="\d+" height="\d+"/, ""), icon.replace(/width="\d+" height="\d+"/, ""), "orthex-mark.svg and app/icon.svg differ");
  const chrome = files.find((f) => f.rel === "components/landing/chrome.tsx").code;
  assert.ok(chrome.includes(notch), "OrthexMark notches differ from app/icon.svg");
  assert.deepEqual(offenders(new RegExp(OLD_NAMES.map((n) => `${n}-mark`).join("|"), "i")), []);
});

test("metadata names Orthex", () => {
  const layout = readFileSync(join(ROOT, "app/layout.tsx"), "utf8");
  assert.ok(/const TITLE = "Orthex \(\$ORTHEX\)/.test(layout), "TITLE does not start with Orthex ($ORTHEX)");
  assert.ok(/applicationName: "Orthex"/.test(layout), "applicationName is not Orthex");
});

test("rendered HTML of / (only when ORTHEX_BRAND_HTML is set)", { skip: !process.env.ORTHEX_BRAND_HTML }, () => {
  const html = readFileSync(process.env.ORTHEX_BRAND_HTML, "utf8");
  assert.ok(!OLD_BRAND.test(html), `old brand in the HTML: ${html.match(OLD_BRAND)?.[0]}`);
  assert.ok(/<title>Orthex/.test(html), "<title> does not start with Orthex");
  assert.ok(/property="og:site_name" content="Orthex/.test(html), "og:site_name is not Orthex");
  assert.ok(html.includes("$ORTHEX"), "$ORTHEX missing from the HTML");
});
