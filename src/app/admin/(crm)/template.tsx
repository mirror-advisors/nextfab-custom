// Re-mounts on every page change, so each new page fades in. Opacity only: a transform here
// would trap fixed-position elements (headers, panels) inside the animating wrapper.
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="nf-page-in">{children}</div>;
}
