import GiftThankYouView from "@/components/GiftThankYouView";

export const dynamic = "force-dynamic";
export const metadata = { title: "NextFab | Your Gift Card", robots: { index: false, follow: false } };

// The giver's confirmation inside NextFab's WordPress gift page: Stripe returns to that page with
// #nf_gift=<id>.<key>, and embed.js loads this instead of the form.
export default async function EmbedGiftThankYou({ searchParams }: { searchParams: Promise<{ g?: string; k?: string }> }) {
  const { g, k } = await searchParams;
  return (
    <main className="px-3 py-6 sm:px-4 print:p-0">
      <GiftThankYouView g={g} k={k} embed />
    </main>
  );
}
