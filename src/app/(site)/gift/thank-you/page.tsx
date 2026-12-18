import { notFound } from "next/navigation";
import SiteHeader from "@/components/SiteHeader";
import PrintButton from "@/components/admin/PrintButton";
import { db } from "@/lib/store";
import { claimUrl, emailState, fulfilGift, giftAmount, giftEmailsOn, giftKeyOk, giverName, recipientName } from "@/lib/gift-cards";
import { signupUrl } from "@/lib/main-site";

export const dynamic = "force-dynamic";
export const metadata = { title: "NextFab | Your Gift Card", robots: { index: false, follow: false } };

// Stripe sends the giver here after paying. Confirms with Stripe directly (the webhook is only a
// backstop), puts the credit on the recipient's account, and shows the gift card to print or forward.
export default async function GiftThankYou({ searchParams }: { searchParams: Promise<{ g?: string; k?: string }> }) {
  const { g, k } = await searchParams;
  if (!g || !giftKeyOk(g, k)) notFound();
  let gift = await db.get("gift_cards", g).catch(() => null);
  if (!gift) notFound();
  if (gift.status === "pending" && gift.stripe_session_id) {
    gift = (await fulfilGift(String(gift.stripe_session_id)).catch((e) => { console.error("[gift] thank-you", g, e); return null; })) ?? gift;
  }
  const ready = gift.status === "active" || gift.status === "redeemed";
  const emailed = giftEmailsOn() ? await emailState(gift.id) : null;
  const forName = recipientName(gift);

  return (
    <>
      <div className="print:hidden"><SiteHeader solid /></div>
      <main className="nf-dots px-4 py-14 print:bg-none print:p-0">
        <div className="mx-auto max-w-2xl">
          {ready ? (
            <>
              <h1 className="text-center text-4xl font-medium print:hidden">Thank you, {String(gift.giver_first_name)}!</h1>
              <p className="mx-auto mt-3 max-w-xl text-center leading-7 text-gray-600 print:hidden">
                {gift.status === "redeemed"
                  ? `${forName} is already a member, so the credit is on their account now and comes off their next payments.`
                  : emailed?.recipient
                    ? `The credit is waiting on ${forName}'s NextFab account, and we're emailing them the gift card below. You'll get a copy too.`
                    : `The credit is waiting on ${forName}'s NextFab account. Print the gift card below or forward it to them: it has everything they need to sign up.`}
              </p>
              <section className="mt-10 border-4 border-nf-blue bg-white p-8 text-center shadow-sm print:shadow-none">
                <p className="text-xs uppercase tracking-[0.3em] text-nf-blue">NextFab gift card</p>
                <p className="mt-4 text-5xl font-medium">{giftAmount(gift)}</p>
                {gift.covers ? <p className="mt-2 text-sm text-gray-600">Covers {String(gift.covers)}</p> : null}
                <p className="mt-4 text-lg">For {forName}</p>
                <p className="text-gray-600">From {giverName(gift)}</p>
                {gift.message ? <p className="mx-auto mt-5 max-w-md whitespace-pre-line italic text-gray-700">&ldquo;{String(gift.message)}&rdquo;</p> : null}
                {gift.status === "active" && (
                  <div className="mt-6 border-t pt-5 text-sm leading-6 text-gray-700">
                    <p>To claim it, open <a className="font-medium text-nf-blue underline break-all" href={claimUrl(gift, signupUrl)}>{claimUrl(gift, signupUrl).replace(/^https?:\/\//, "")}</a>, or sign up at <span className="font-medium">{signupUrl().replace(/^https?:\/\//, "")}</span> and enter this code on the form:</p>
                    <p className="mt-2 font-mono text-2xl tracking-widest">{String(gift.code)}</p>
                    <p className="mt-3 text-xs text-gray-500">Credit applies to membership and add-on payments until it&apos;s used up. Not valid for Maker Series courses.</p>
                  </div>
                )}
              </section>
              <div className="mt-6 text-center"><PrintButton /></div>
            </>
          ) : (
            <>
              <h1 className="text-center text-3xl font-medium">We&apos;re confirming your payment</h1>
              <p className="mx-auto mt-3 max-w-xl text-center leading-7 text-gray-600">
                {gift.status === "cancelled"
                  ? "This gift card was cancelled. Contact Member Services with any questions."
                  : "This can take a moment (bank payments take a few days). Refresh this page to check again; your receipt from Stripe arrives by email."}
              </p>
            </>
          )}
        </div>
      </main>
    </>
  );
}
