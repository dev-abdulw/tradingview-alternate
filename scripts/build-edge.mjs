/**
 * Bundles the portfolio Edge Function for Netlify into one self-contained ESM
 * file (no bare or extensionless imports for the Deno runtime to resolve).
 * `react-server` makes `import "server-only"` resolve to its empty module.
 */
import { build } from "esbuild";

await build({
  entryPoints: ["src/server/portfolio/edge-handler.ts"],
  outfile: "netlify/edge-functions/portfolio-data.js",
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  conditions: ["react-server"],
  mainFields: ["module", "main"],
  legalComments: "none",
  logLevel: "info",
});
