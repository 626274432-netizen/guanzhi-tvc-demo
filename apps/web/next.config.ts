import type { NextConfig } from "next";
const config: NextConfig = {
  devIndicators: false,
  serverExternalPackages: ["pg", "pg-boss", "sharp"],
  poweredByHeader: false,
};
export default config;
