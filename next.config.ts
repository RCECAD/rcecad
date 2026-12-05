import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Dev server blocks /_next assets for non-localhost hosts; without this the LAN page never hydrates.
  allowedDevOrigins: ["192.168.100.144"],
  devIndicators: false,
};

export default nextConfig;
