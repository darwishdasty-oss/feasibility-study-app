import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: false,
  // R2-11: the TypeScript error suppression was removed; the production
  // build type-checks strictly (bunx tsc --noEmit must pass with 0 errors).
};

export default nextConfig;
