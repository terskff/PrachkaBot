import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Fresh module URLs recover WebKit's poisoned modulepreload cache (270357).
  assetPrefix: '/client-20261002',
};

export default nextConfig;
