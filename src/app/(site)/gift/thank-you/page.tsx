import SiteHeader from "@/components/SiteHeader";
import GiftThankYouView from "@/components/GiftThankYouView";

export const dynamic = "force-dynamic";
export const metadata = { title: "NextFab | Your Gift Card", robots: { index: false, follow: false } };

// Stripe sends the giver here after paying on this app's /gift page (the WordPress embed has its own).
export default async function GiftThankYou({ searchParams }: { searchParams: Promise<{ g?: string; k?: string }> }) {
  const { g, k } = await searchParams;
  return (
    <>
      <div className="print:hidden"><SiteHeader solid /></div>
      <main className="nf-dots px-4 py-14 print:bg-none print:p-0">
        <GiftThankYouView g={g} k={k} />
      </main>
    </>
  );
}
