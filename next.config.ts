import type { NextConfig } from "next";
import { frameAncestors } from "./src/lib/embed-origins";

const nextConfig: NextConfig = {
  experimental: {
    // Server-action uploads (24-hour insurance certificates, help-desk photos). Vercel caps
    // request bodies at 4.5 MB, so files are limited to 4 MB in validation.ts.
    serverActions: { bodySizeLimit: "4.5mb" },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      // Nothing may be framed by another site, except the embeddable forms under /embed.
      { source: "/:path((?!embed(?:/|$)).*)", headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }] },
      {
        source: "/embed/:path*",
        headers: [
          { key: "Content-Security-Policy", value: `frame-ancestors ${frameAncestors()}` },
          { key: "X-Robots-Tag", value: "noindex" },
        ],
      },
      // Staff pages never belong in search results.
      { source: "/admin/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
    ];
  },
};

export default nextConfig;
