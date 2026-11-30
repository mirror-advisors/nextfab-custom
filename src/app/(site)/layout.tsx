import SiteFooter from "@/components/SiteFooter";
import ScrollReveal from "@/components/motion/ScrollReveal";

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <SiteFooter />
      <ScrollReveal />
    </>
  );
}
