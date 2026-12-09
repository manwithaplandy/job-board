import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isPublicPath } from "@/lib/paths";

export async function updateSession(request: NextRequest): Promise<NextResponse> {
  // Fast-path: no auth cookie → skip Supabase client creation and JWT verification
  // completely (for both public routes and unauthenticated private/bot probes).
  const hasAuthCookie = request.cookies.getAll().some(c => c.name.startsWith("sb-"));
  if (!hasAuthCookie) {
    if (isPublicPath(request.nextUrl.pathname)) {
      // No session: the home page is the public board (app/board). Rewrite, not redirect,
      // so the visitor's URL stays "/" and the agent page's reads are skipped entirely. The
      // rewrite target is the request's own URL with the path swapped, so the query string
      // (?page=, ?older=) reaches the board; a bare "/board" would drop it.
      if (request.nextUrl.pathname === "/") {
        const url = request.nextUrl.clone();
        url.pathname = "/board";
        return NextResponse.rewrite(url);
      }
      return NextResponse.next();
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // getClaims() verifies the access-token JWT LOCALLY (WebCrypto) using the
  // project's ES256 asymmetric signing key, instead of getUser()'s network
  // round-trip to GoTrue in us-west-1 on every request. The JWKS is fetched
  // once per process and cached, so warm requests do zero auth network I/O.
  // It still calls getSession() underneath, so an expired token is refreshed
  // and the rotated cookies are written (the setAll callback above), preserving
  // session refresh. Tradeoff: a server-side-revoked token stays valid until it
  // expires (<=1h) rather than being caught immediately — acceptable for this
  // single-tenant board.
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;

  if (!claims && !isPublicPath(request.nextUrl.pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }
  // /board is the signed-out board. A signed-in visitor landing on it directly (typed
  // URL, stale link) belongs on their home page, the agent page at /.
  if (claims && request.nextUrl.pathname === "/board") {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }
  return response;
}
