import { cookies } from "next/headers";
import { parseBoardFilters, serializeBoardFilters } from "@/lib/rolefit/boardFilters";

const COOKIE = "board_filters";
const MAX_AGE = 60 * 60 * 24 * 180; // 180 days

// The public board's saved filters, kept in an httpOnly cookie. The board's server render
// is the same for every visitor (the older-live choice aside, which rides the query
// string), so the client reads the saved state here after mount and writes it back as the
// visitor changes filters. Total-parsed: an absent/corrupt cookie yields defaults.
export async function GET(req: Request) {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none")
    return Response.json({ error: "forbidden" }, { status: 403 });
  const store = await cookies();
  return Response.json(parseBoardFilters(store.get(COOKIE)?.value), {
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function POST(req: Request) {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none")
    return Response.json({ error: "forbidden" }, { status: 403 });

  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    // Malformed body → parseBoardFilters yields defaults.
  }

  try {
    const store = await cookies();
    store.set(COOKIE, serializeBoardFilters(parseBoardFilters(body)), {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: MAX_AGE,
    });
    return Response.json({ ok: true });
  } catch (e) {
    // Best-effort: never block filtering on a persistence failure.
    console.error("board-filters save failed", e);
    return Response.json({ ok: false }, { status: 200 });
  }
}
