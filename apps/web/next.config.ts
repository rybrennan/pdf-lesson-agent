import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // unpdf ships its own pdf.js build; keep it out of the server bundle.
  serverExternalPackages: ["@copilotkit/runtime", "unpdf", "pg"],
  // Shared workspace package is plain TypeScript source.
  transpilePackages: ["@lesson/db"],
};

export default nextConfig;
