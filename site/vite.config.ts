import { defineConfig } from "vitest/config";

// `pnpm dev:fixture` serves the synthetic dev fixture (site/fixture/public,
// written by `pnpm fixture`) instead of the real outputs in site/public/data.
const fixture = process.env.NEDERHEX_FIXTURE === "1";

export default defineConfig({
  publicDir: fixture ? "fixture/public" : "public",
  build: { target: "es2022", chunkSizeWarningLimit: 1200 },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
