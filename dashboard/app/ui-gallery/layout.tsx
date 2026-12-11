import type { Metadata } from "next";
import type { ReactNode } from "react";
import { GallerySeal } from "./GallerySeal";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

// Every gallery page stands on the seal: no request that could change anything leaves a gallery page, whatever
// the page under it forgot to stub (GallerySeal.tsx).
export default function UiGalleryLayout({ children }: { children: ReactNode }) {
  return <GallerySeal>{children}</GallerySeal>;
}
