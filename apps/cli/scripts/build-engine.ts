// Only the shared editor engine is bundled. Native CLI releases embed this
// portable JS as data and interpret it without JIT or external JS runtimes.
import { RASTER_LIMITS } from "@nodetto/core";
import { FALLBACK_FONT_FILES, FONT_FILES } from "../src/render-profile.ts";
import { loadRawSkillFiles } from "../src/skills-source.ts";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
const root = resolve(import.meta.dir, "..");
const output =
  process.env.NODETTO_ENGINE_OUT_DIR ?? resolve(root, "native/engine");
mkdirSync(output, { recursive: true });
const bundledSkills = loadRawSkillFiles(resolve(root, "skills"));
const build = await Bun.build({
  entrypoints: [resolve(root, "src/native-engine.ts")],
  target: "browser",
  format: "iife",
  minify: true,
  outdir: output,
  naming: "diagram.js",
  plugins: [
    {
      name: "native-raster",
      setup(builder) {
        // Native exports always provide their renderer. Make accidental calls to
        // the source-only fallback fail rather than bundle Node modules.
        builder.onResolve({ filter: /raster-backend\.ts$/ }, () => ({
          path: "raster-backend",
          namespace: "native",
        }));
        builder.onLoad({ filter: /.*/, namespace: "native" }, () => ({
          contents:
            'export function rasterize() { throw new Error("Native renderer required"); } export const pngToPdf = rasterize;',
          loader: "js",
        }));
      },
    },
    {
      name: "native-skills",
      setup(builder) {
        // Embed apps/cli/skills/**/*.md scanned at build time so the native
        // binary serves the exact same Markdown skills without fs access.
        builder.onResolve({ filter: /skills-source\.ts$/ }, () => ({
          path: "skills-source",
          namespace: "native-skills",
        }));
        builder.onLoad({ filter: /.*/, namespace: "native-skills" }, () => ({
          contents: `export const BUILTIN_SKILL_FILES = ${JSON.stringify(bundledSkills)};`,
          loader: "js",
        }));
      },
    },
  ],
});
if (!build.success)
  throw new AggregateError(build.logs, "Cannot bundle native diagram engine");

// Native allocation guards use the same policy as the browser and reference CLI.
await Bun.write(
  resolve(output, "render-profile.json"),
  JSON.stringify({
    fonts: FONT_FILES,
    fallbackFonts: FALLBACK_FONT_FILES,
    limits: RASTER_LIMITS,
  }),
);
