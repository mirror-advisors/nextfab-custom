// Public site header. Loads the announcement banner (set by staff under Website banner)
// on the server, then renders the interactive header bar.
import { liveBanner } from "@/lib/banner";
import SiteHeaderBar, { Logo } from "./SiteHeaderBar";

export { Logo };

export default async function SiteHeader({ solid = false }: { solid?: boolean }) {
  const banner = await liveBanner();
  return <SiteHeaderBar solid={solid} banner={banner} />;
}
