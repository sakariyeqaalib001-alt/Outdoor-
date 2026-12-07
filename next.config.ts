import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The training copy (T-24) builds into its own folder so it can run next to the normal app.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  cacheComponents: true,
  // Report PDFs (D-45) read the brand font and logo from brand/ at run time.
  outputFileTracingIncludes: {
    "/api/reports/*": ["./brand/fonts/web/signika-400.woff", "./brand/fonts/web/signika-600.woff", "./brand/logo/png/primary/so-logo-primary-256.png"],
    "/api/payroll/*": ["./brand/fonts/web/signika-400.woff", "./brand/fonts/web/signika-600.woff", "./brand/logo/png/primary/so-logo-primary-256.png"],
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
