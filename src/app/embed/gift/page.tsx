import GiftForm from "@/components/GiftForm";
import { GIFT_MAX, GIFT_MIN } from "@/lib/gift-cards";
import { safeEmbedReturn } from "@/lib/embed-origins";

export const dynamic = "force-dynamic";
export const metadata = { title: "NextFab | Gift a Membership" };

// The gift card form on its own, for an iframe on nextfab.com (public/embed.js with
// data-nextfab-form="gift"). `return` is the WordPress page it sits on: Stripe's "back" link
// returns there. After payment the giver lands on this app's gift card page (/gift/thank-you).
export default async function EmbedGiftPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return (
    <main className="px-3 py-6 sm:px-4">
      <div className="mx-auto max-w-2xl">
        <p className="mx-auto max-w-xl text-center leading-7 text-gray-600">
          Give a maker a membership. Pick a plan, or any amount: it becomes a credit on their NextFab account that comes off their membership payments, starting with their first month, until it&apos;s used up. Gift cards don&apos;t cover Maker Series courses.
        </p>
        <GiftForm min={GIFT_MIN} max={GIFT_MAX} embed={{ returnUrl: safeEmbedReturn(sp.return) }} />
      </div>
    </main>
  );
}
