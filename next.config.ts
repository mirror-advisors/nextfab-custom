import type { NextConfig } from "next";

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
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
      // Staff pages never belong in search results.
      { source: "/admin/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
    ];
  },
};

export default nextConfig;
