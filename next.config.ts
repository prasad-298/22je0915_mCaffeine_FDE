import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  // pdf.js (inside unpdf) must not be bundled/minified by the server build.
  serverExternalPackages: ["unpdf"],
};

export default nextConfig;
