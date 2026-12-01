import { defineConfig } from "vite";

/** SSR bundle of scripts/pack-cli.ts (src/core/registry.ts needs import.meta.glob, so plain node cannot run it). */
export default defineConfig({
  logLevel: "warn",
  build: {
    ssr: "scripts/pack-cli.ts",
    outDir: "node_modules/.cache/pack-cli",
    emptyOutDir: true,
    target: "node20",
    minify: false,
    rollupOptions: { output: { format: "es", entryFileNames: "pack-cli.mjs" } },
  },
  ssr: { external: ["fflate", "zod"] },
});
