import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: process.env.ISE_DEV_ORIGINS?.split(",").map((host) => host.trim()).filter(Boolean),
  turbopack: {
    root: process.cwd()
  }
};

export default nextConfig;
