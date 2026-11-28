// Lets the Vitest-style tests run on plain Node 24 (built-in TypeScript type stripping)
// when `npm install` is not possible (very slow network on the dev machine).
// Usage: node --import ./tests/node-runner/register.mjs --test tests/unit/*.test.ts
// DEPS_DIR may point at a folder whose node_modules holds unpdf / supabase-js / pg.
import { registerHooks } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const fallbackParent = process.env.DEPS_DIR ? pathToFileURL(path.join(process.env.DEPS_DIR, "index.js")).href : null;

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "vitest") return { url: pathToFileURL(path.join(here, "vitest-shim.mjs")).href, shortCircuit: true };
    if (spec === "server-only") return { url: pathToFileURL(path.join(root, "tests/server-only-stub.ts")).href, shortCircuit: true };
    if (spec.startsWith("@/")) spec = pathToFileURL(path.join(root, "src", spec.slice(2))).href;
    const parent = ctx.parentURL ?? "";
    if ((spec.startsWith(".") || spec.startsWith("file:")) && parent.startsWith("file:") && !parent.includes("node_modules")) {
      const p = fileURLToPath(spec.startsWith("file:") ? spec : new URL(spec, parent));
      for (const ext of ["", ".ts", ".tsx", "/index.ts"]) {
        if (fs.existsSync(p + ext) && fs.statSync(p + ext).isFile()) return { url: pathToFileURL(p + ext).href, shortCircuit: true };
      }
    }
    try {
      return next(spec, ctx);
    } catch (e) {
      if (fallbackParent && !spec.startsWith(".") && !spec.startsWith("file:")) return next(spec, { ...ctx, parentURL: fallbackParent });
      throw e;
    }
  },
});
