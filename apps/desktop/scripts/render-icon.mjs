/**
 * Renders the Orthex mark (app/icon.svg) to build/icon.png, the 256x256 icon electron-builder turns into the
 * Windows .ico. The PNG is committed; rerun this (`node scripts/render-icon.mjs`) only when the mark changes.
 * Uses sharp, which the workspace already has through Next.
 */
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const svg = fileURLToPath(new URL("../../../app/icon.svg", import.meta.url));
const png = fileURLToPath(new URL("../build/icon.png", import.meta.url));

// The SVG is 64px wide; render at a density that makes it at least 256px, then fit it exactly.
await sharp(svg, { density: 72 * 4 }).resize(256, 256).png().toFile(png);
console.log(`Wrote ${png}`);
