import Link from "next/link";
import SiteHeader from "@/components/SiteHeader";

export const metadata = { title: "Page not found | NextFab" };

export default function NotFound() {
  return (
    <>
      <SiteHeader solid />
      <main className="nf-dots grid min-h-[70vh] place-items-center px-4 py-16">
        <div className="max-w-md bg-white p-10 text-center shadow-lg">
          <p className="text-sm uppercase tracking-widest text-nf-blue">404</p>
          <h1 className="mt-2 text-3xl font-medium">We can&apos;t find that page</h1>
          <p className="mt-3 text-gray-600">The link may be old or mistyped.</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link href="/" className="nf-btn">Home</Link>
            <Link href="/join" className="border border-nf-blue px-6 py-2.5 font-medium text-nf-blue">Join NextFab</Link>
          </div>
        </div>
      </main>
    </>
  );
}
