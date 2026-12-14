// The entry pages (/login, /signup, /reset-password) are static (#89): one HTML file each, the page as it is with no
// query. The browser paints that file before React runs, so a URL whose query changes the page (an invite code to
// fill in, an error to show, the "sent" confirmation in the form's place) painted the wrong page first: the empty
// form, then the real one about 60 ms later (Task M fix round 1, D9). /login?error= did the same.
//
// A layout effect cannot stop that frame, since it runs after the file is already on screen. So:
// - ENTRY_QUERY_INIT_SCRIPT, inline in <head> (app/layout.tsx, beside the theme's), runs before anything is painted.
//   On an entry page whose query names one of the parameters the page reads, it marks <html> as pending, and
//   components/ui/entry-shell.css hides the entry shell while the mark is there.
// - The components that read the query (components/auth/AuthEntryQueryState.tsx) take the mark off in a layout
//   effect, in the commit that draws the page for its query: the first frame that shows the shell shows it right.
// - If React never arrives, the script takes the mark off itself after ENTRY_QUERY_REVEAL_MS, and the static form
//   shows as it used to. With scripts off nothing is ever hidden. A visit with no query is not touched at all: the
//   static form is painted at once.
//
// The page stays static: nothing here reads the request on the server.

/** The routes whose page reads its query in the browser. */
export const ENTRY_QUERY_PATHS = ["/login", "/signup", "/reset-password"] as const;

/** Every query parameter one of those pages reads. A parameter with no value changes nothing, as on the page. */
export const ENTRY_QUERY_PARAMS = ["code", "error", "sent", "deleted"] as const;

/** On <html> while an entry page waits to be drawn for its query. */
export const ENTRY_QUERY_ATTRIBUTE = "data-entry-query";

/** How long the mark may stay if nothing takes it off. */
export const ENTRY_QUERY_REVEAL_MS = 3000;

// A string injected into <head>: self-contained (no imports, no closure over this module) and it never throws.
// lib/entryQuery.test.ts runs it against every kind of URL.
export const ENTRY_QUERY_INIT_SCRIPT = `(function(){try{var l=window.location,p=l.pathname.replace(/\\/+$/,"");if(${JSON.stringify(ENTRY_QUERY_PATHS)}.indexOf(p)===-1)return;var q=new URLSearchParams(l.search),k=${JSON.stringify(ENTRY_QUERY_PARAMS)},h=document.documentElement;for(var i=0;i<k.length;i++){if(q.get(k[i])){h.setAttribute(${JSON.stringify(ENTRY_QUERY_ATTRIBUTE)},"pending");setTimeout(function(){h.removeAttribute(${JSON.stringify(ENTRY_QUERY_ATTRIBUTE)})},${ENTRY_QUERY_REVEAL_MS});break}}}catch(x){}})();`;

/** The page is drawn for its query: let it be painted. Call from a layout effect. */
export function showEntryQueryPage(): void {
  document.documentElement.removeAttribute(ENTRY_QUERY_ATTRIBUTE);
}
