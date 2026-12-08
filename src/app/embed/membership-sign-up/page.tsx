import SignupForm from "@/components/SignupForm";
import { loadSignupPage } from "@/lib/signup-page";
import { safeEmbedReturn } from "@/lib/embed-origins";
import { mainUrl } from "@/lib/main-site";

export const dynamic = "force-dynamic";
export const metadata = { title: "NextFab | Membership Agreement" };

// The membership sign-up form on its own, for the iframe on nextfab.com (public/embed.js).
// Same URL parameters as /join/membership-sign-up (type, plan, addon, course, group, resume),
// plus `return`: the WordPress page it sits on, where Stripe's "back" link returns to.
export default async function EmbedSignupPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { type, groups, courses, initial, alreadyPaid, resume } = await loadSignupPage(sp);
  const links = { junior: mainUrl("junior"), contact: mainUrl("contact") };

  return (
    <main className="px-3 py-6 sm:px-4">
      <div className="mx-auto max-w-6xl">
        {alreadyPaid ? (
          <p className="bg-white p-8 text-center shadow-sm">This sign-up is already complete. Welcome to NextFab!</p>
        ) : (
          <SignupForm
            type={type} groups={groups} courses={courses} initial={initial} resume={resume}
            embed={{ returnUrl: safeEmbedReturn(sp.return), links }}
          />
        )}
      </div>
    </main>
  );
}
