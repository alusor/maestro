// Cross-platform copy of public/ and .next/static into .next/standalone.
// Next's output:"standalone" emits a minimal server but does NOT copy public/
// or .next/static — without this step those assets 404 at runtime.
// Run after `next build`: node scripts/copy-standalone-assets.mjs
// Uses node:fs cpSync (Node 16.7+) so it works on macOS and Windows.

import { cpSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const standalone = join(root, ".next", "standalone");

if (!existsSync(standalone)) {
  console.error(
    "Missing .next/standalone — run next build with output:'standalone' first"
  );
  process.exit(1);
}

// copy public/ if present
const pub = join(root, "public");
if (existsSync(pub)) {
  cpSync(pub, join(standalone, "public"), { recursive: true });
  console.log("copied public/");
}

// copy .next/static -> .next/standalone/.next/static
const staticSrc = join(root, ".next", "static");
const staticDest = join(standalone, ".next", "static");
mkdirSync(join(standalone, ".next"), { recursive: true });
cpSync(staticSrc, staticDest, { recursive: true });
console.log("copied .next/static");
