import type { Metadata } from "next";
import { ComingSoon } from "@/components/coming-soon";

export const metadata: Metadata = { title: "About Us" };

export default function AboutPage() {
  return (
    <ComingSoon
      title="About GHBucketlist"
      description="We help people discover, book, and gift the best of Ghana — all in one place. Our full story is coming soon."
    />
  );
}
