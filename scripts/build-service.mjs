// Bundle a TypeScript service to runnable ESM with esbuild.
//
// Why a bundler: source uses extensionless imports (moduleResolution "Bundler"),
// which bare `node` cannot resolve at runtime. esbuild resolves them at build
// time and inlines workspace packages (e.g. @audioscratch/shared, which ships
// as raw TypeScript) into the output, while leaving real npm dependencies
// external so they load from node_modules as usual.
//
// Usage (run from a service workspace dir):
//   node ../../scripts/build-service.mjs src/main.ts [src/healthcheck.ts ...]
// Output preserves the src/ layout under dist/ (e.g. src/main.ts -> dist/src/main.js),
// so existing `node dist/src/*.js` start and healthcheck commands keep working.

import { build } from "esbuild";
import { readFileSync, rmSync } from "node:fs";

const entryPoints = process.argv.slice(2);
if (entryPoints.length === 0) {
  console.error("build-service: at least one entry point is required");
  process.exit(1);
}

// Start from a clean dist so stale outputs never linger between builds.
rmSync("dist", { recursive: true, force: true });

const pkg = JSON.parse(readFileSync(new URL("package.json", `file://${process.cwd()}/`), "utf8"));

// Externalize real npm dependencies; bundle workspace packages (raw TS source).
const external = Object.keys(pkg.dependencies ?? {}).filter((dep) => !dep.startsWith("@audioscratch/"));

await build({
  entryPoints,
  outdir: "dist",
  outbase: ".",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  sourcemap: true,
  external,
  logLevel: "info"
});
