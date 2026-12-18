import SiteHeader from "@/components/SiteHeader";
import GiftForm from "@/components/GiftForm";
import { GIFT_MAX, GIFT_MIN, GIFT_PRESETS } from "@/lib/gift-cards";

export const metadata = { title: "NextFab | Gift a Membership" };

export default async function GiftPage({ searchParams }: { searchParams: Promise<{ cancelled?: string }> }) {
  const { cancelled } = await searchParams;
  return (
    <>
      <SiteHeader solid />
      <main className="nf-dots px-4 py-14">
        <div className="mx-auto max-w-2xl">
          <h1 className="text-center text-4xl font-medium">Gift a NextFab Membership</h1>
          <p className="mx-auto mt-3 max-w-xl text-center leading-7 text-gray-600">
            Give a maker credit toward their NextFab membership. The gift card amount comes off their membership and add-on payments, starting with their first month, until it&apos;s used up. Gift cards don&apos;t cover Maker Series courses.
          </p>
          <GiftForm presets={GIFT_PRESETS} min={GIFT_MIN} max={GIFT_MAX} cancelled={cancelled === "1"} />
        </div>
      </main>
    </>
  );
}
