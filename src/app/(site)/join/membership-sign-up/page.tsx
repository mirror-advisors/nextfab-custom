import SiteHeader from "@/components/SiteHeader";
import SignupForm from "@/components/SignupForm";
import { SIGNUP_TYPES } from "@/lib/pricing";
import { loadSignupPage } from "@/lib/signup-page";

export const dynamic = "force-dynamic";

export const metadata = { title: "NextFab | Membership Agreement" };

const COPY = {
  membership: "Co-work, artwork, invention, and entrepreneurship in the ultimate place for innovation. Join a vibrant and diverse community of creative, entrepreneurial people like you — become a NextFab Member!",
  group: "Joining NextFab through your organization? Pick your group, tell us about yourself and sign the membership agreement.",
  "maker-series": "Enroll in a Maker Series course: a guided, project-based program that includes membership while you learn.",
};

export default async function SignupPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { type, groups, courses, initial, alreadyPaid, resume } = await loadSignupPage(await searchParams);

  return (
    <>
      <SiteHeader solid />
      <section className="relative bg-cover bg-center py-16 text-center text-white" style={{ backgroundImage: "url(https://nextfab.com/wp-content/uploads/2021/10/nextfab-membership-signup-hero.jpg)" }}>
        <div className="absolute inset-0 bg-[rgba(0,22,33,0.7)]" />
        <div className="relative mx-auto max-w-3xl px-4">
          <p className="text-sm uppercase tracking-[0.3em] text-nf-ice">{SIGNUP_TYPES[type]}</p>
          <h1 className="mt-2 text-4xl font-medium sm:text-5xl">Membership Agreement</h1>
          <p className="mt-4 leading-7 text-white/85">{COPY[type]}</p>
        </div>
      </section>
      <main className="nf-dots px-4 py-12">
        <div className="mx-auto max-w-6xl">
          {alreadyPaid ? (
            <p className="bg-white p-8 text-center shadow-sm">This sign-up is already complete. Welcome to NextFab!</p>
          ) : (
            <SignupForm type={type} groups={groups} courses={courses} initial={initial} resume={resume} />
          )}
        </div>
      </main>
    </>
  );
}
