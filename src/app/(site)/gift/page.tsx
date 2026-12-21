import SiteHeader from "@/components/SiteHeader";
import GiftForm from "@/components/GiftForm";
import { GIFT_MAX, GIFT_MIN } from "@/lib/gift-cards";
import { GIFT_INTRO } from "@/lib/gift-bundles";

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
            {GIFT_INTRO}
          </p>
          <GiftForm min={GIFT_MIN} max={GIFT_MAX} cancelled={cancelled === "1"} />
        </div>
      </main>
    </>
  );
}
