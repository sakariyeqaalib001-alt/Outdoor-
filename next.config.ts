import type { NextConfig } from "next";
import { securityHeaders } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  // The training copy (T-24) builds into its own folder so it can run next to the normal app.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  cacheComponents: true,
  // Report PDFs (D-45) and voucher cards read the brand font and logo from brand/ at run time.
  outputFileTracingIncludes: {
    "/api/reports/*": ["./brand/fonts/web/signika-400.woff", "./brand/fonts/web/signika-600.woff", "./brand/logo/png/primary/so-logo-primary-256.png"],
    "/api/payroll/*": ["./brand/fonts/web/signika-400.woff", "./brand/fonts/web/signika-600.woff", "./brand/logo/png/primary/so-logo-primary-256.png"],
    // Voucher cards (V3, T-56): fonts, the logo on white and on black, and the triangle pattern.
    "/api/vouchers/print/**": [
      "./brand/fonts/web/signika-400.woff", "./brand/fonts/web/signika-600.woff", "./brand/logo/png/primary/so-logo-primary-512.png",
      "./brand/logo/png/reverse/so-logo-reverse-on-black-512.png", "./brand/pattern/so-triangle-pattern-full.jpg",
    ],
  },
  partialPrefetching: true,
  // Browser security headers on every response (P20-1, T-71); HTTPS-only rules only when hosted on Vercel.
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders({ dev: process.env.NODE_ENV === "development", https: Boolean(process.env.VERCEL) }) }];
  },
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
