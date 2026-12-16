/**
 * Browser security headers for every response (SDD §23.1, P20-1, T-71). Set once in next.config.ts.
 *
 * The browser only talks to this site: Supabase, Telesom, Kobo and Meta are called from the server, so connect-src is
 * 'self'. Without nonces (they would turn off the static shells of Cache Components), Next.js needs 'unsafe-inline' for
 * its inline scripts; development also needs 'unsafe-eval' and the hot-reload websocket. frame-src blob: is the
 * voucher print preview (a PDF made in the browser); camera, microphone and location are switched off (QR codes are scanned with the phone's own camera app).
 * HTTPS-only rules (HSTS, upgrade-insecure-requests) are sent only when hosted on HTTPS (Vercel): the training copy
 * on a computer is plain http://<address>:3001 and would break with them.
 */
export type HeaderOptions = { dev: boolean; https: boolean };

export function contentSecurityPolicy({ dev, https }: HeaderOptions): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    "media-src 'self'",
    "frame-src 'self' blob:",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

export function securityHeaders(options: HeaderOptions): { key: string; value: string }[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(options) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    ...(options.https ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
  ];
}
