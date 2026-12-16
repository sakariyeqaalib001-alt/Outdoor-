import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";
import { contentSecurityPolicy, securityHeaders } from "@/lib/security-headers";

/** P20-1 (T-71, SDD §23.1): browser security headers on every response. */
const header = (list: { key: string; value: string }[], key: string) => list.find((h) => h.key === key)?.value;

describe("security headers", () => {
  it("hosted (Vercel, production): strict policy, no embedding, HTTPS only", () => {
    const h = securityHeaders({ dev: false, https: true });
    const csp = header(h, "Content-Security-Policy")!;
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("upgrade-insecure-requests");
    expect(csp).not.toContain("unsafe-eval");
    expect(header(h, "X-Frame-Options")).toBe("DENY");
    expect(header(h, "X-Content-Type-Options")).toBe("nosniff");
    expect(header(h, "Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(header(h, "Permissions-Policy")).toContain("camera=()");
    expect(header(h, "Permissions-Policy")).toContain("geolocation=()");
    expect(header(h, "Strict-Transport-Security")).toMatch(/max-age=\d{8}/);
  });

  it("the training copy on a computer (plain http) gets no HTTPS-only rules; development allows hot reload", () => {
    const local = securityHeaders({ dev: false, https: false });
    expect(header(local, "Strict-Transport-Security")).toBeUndefined();
    expect(header(local, "Content-Security-Policy")).not.toContain("upgrade-insecure-requests");
    const dev = contentSecurityPolicy({ dev: true, https: false });
    expect(dev).toContain("'unsafe-eval'");
    expect(dev).toContain("ws:");
  });

  it("next.config sends them on every path", async () => {
    const rules = await nextConfig.headers!();
    expect(rules).toHaveLength(1);
    expect(rules[0].source).toBe("/:path*");
    expect(rules[0].headers.map((h) => h.key)).toContain("Content-Security-Policy");
  });
});
