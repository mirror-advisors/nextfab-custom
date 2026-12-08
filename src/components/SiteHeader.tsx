// Public site header. Loads the announcement banner (set by staff under Website banner)
// on the server, then renders the interactive header bar.
import { liveBanner } from "@/lib/banner";
import { mainUrl } from "@/lib/main-site";
import SiteHeaderBar, { Logo, type HeaderNav } from "./SiteHeaderBar";

export { Logo };

/** nextfab.com's real menu, for pages members reach after leaving the embedded form. */
function mainSiteNav(): HeaderNav {
  return {
    home: mainUrl("home"),
    left: [
      { label: "About", href: mainUrl("about"), sub: [["About NextFab", mainUrl("about")], ["Workshops", mainUrl("workshops")]] },
      { label: "Membership", href: mainUrl("join"), sub: [["Take a Tour", mainUrl("tour")], ["Join", mainUrl("join")], ["Membership Sign-Up", mainUrl("signup")], ["Junior Membership", mainUrl("junior")]] },
    ],
    right: [
      { label: "Our Members", href: mainUrl("members") },
      { label: "Events", href: mainUrl("events") },
      { label: "Contact", href: mainUrl("contact") },
    ],
  };
}

/** `mainSite`: menu links go to nextfab.com instead of this app's mirror pages. */
export default async function SiteHeader({ solid = false, mainSite = false }: { solid?: boolean; mainSite?: boolean }) {
  const banner = await liveBanner();
  return <SiteHeaderBar solid={solid} banner={banner} nav={mainSite ? mainSiteNav() : undefined} />;
}
