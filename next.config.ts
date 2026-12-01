import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["172.26.144.1"],
  turbopack: {
    root: process.cwd()
  }
};

export default nextConfig;
