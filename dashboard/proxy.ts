import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  // Run on app/API routes that need session refresh or redirects; skip Next internals,
  // static/public assets, static public pages, Stripe webhooks, and router prefetches.
  matcher: [
    {
      source:
        "/((?!_next/static|_next/image|favicon\\.ico|\\.well-known/|privacy(?:/|$)|terms(?:/|$)|ui-gallery(?:/|$)|api/stripe/webhook(?:/|$)|login$|signup$|reset-password$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|json|webmanifest|woff2?|css|js|map)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
