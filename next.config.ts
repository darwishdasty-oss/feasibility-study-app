import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Pin the standalone-output tracing root to the repo directory: without it,
  // Next infers a workspace root from any ancestor package.json/lockfile and
  // emits .next/standalone/<relative-path>/server.js instead of
  // .next/standalone/server.js — which breaks the Electron packaging layout
  // (electron/main.js spawns .next/standalone/server.js) and differs between
  // the CI runner, the author machine and other environments.
  outputFileTracingRoot: __dirname,
  reactStrictMode: false,
  // R2-11: the TypeScript error suppression was removed; the production
  // build type-checks strictly (bunx tsc --noEmit must pass with 0 errors).
};

export default nextConfig;
