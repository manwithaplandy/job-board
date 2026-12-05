// The title a stored view shows (spec 10 S6.3): the heading its view frame draws, and the label
// of the tab that holds it. A reactive, tree or sandbox view carries its title in the parsed view;
// `payload` there is the blocks fallback, which is built without one. Pure, with only a type
// import, so client code and the legacy projection both use it.
import type { HostSurface } from "./host";

/** The surface's displayed title, or null when it has none (blank counts as none). */
export function surfaceTitle(surface: Pick<HostSurface, "view" | "payload">): string | null {
  const title =
    surface.view.kind === "reactive"
      ? surface.view.reactive.title
      : surface.view.kind === "tree"
        ? surface.view.tree.title
        : surface.view.kind === "sandbox"
          ? surface.view.document.title
          : surface.payload.title;
  return typeof title === "string" && title.trim() !== "" ? title : null;
}
