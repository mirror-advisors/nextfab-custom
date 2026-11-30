// Shown the moment a staff member clicks a tab, while the server fetches that page's
// data. Also lets Next prefetch the console shell, so clicks feel instant.
export default function Loading() {
  return (
    <div role="status" aria-live="polite" className="animate-pulse space-y-6">
      <span className="sr-only">Loading…</span>
      <div className="h-7 w-56 rounded bg-gray-200" />
      <div className="grid gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((i) => <div key={i} className="h-24 rounded-lg bg-white ring-1 ring-gray-200" />)}
      </div>
      <div className="space-y-2 rounded-lg bg-white p-4 ring-1 ring-gray-200">
        {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="h-5 rounded bg-gray-100" />)}
      </div>
    </div>
  );
}
