import { NextResponse } from "next/server";
import { liveBanner } from "@/lib/banner";
import { toMainSite } from "@/lib/main-site";

// The banner staff set under Website banner, for nextfab.com (public/banner.js fills the theme's
// announcement bar with it). Public and read-only: it's the same text the site shows anyway.
// Links to this app's mirror pages ("/tour") are turned into nextfab.com links.
export const revalidate = 60;

export async function GET() {
  const b = await liveBanner();
  const banner = b ? { message: b.message, link_url: b.link_url ? toMainSite(b.link_url) : null, link_label: b.link_url ? b.link_label || "Learn more" : null } : null;
  return NextResponse.json({ banner }, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300",
    },
  });
}
