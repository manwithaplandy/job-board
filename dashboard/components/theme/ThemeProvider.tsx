"use client";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { Theme } from "@astryxdesign/core/theme";
import { sunnyTheme } from "@/themes/sunny/built/sunny";
import { readThemeChoice, THEME_COOKIE, writeThemeColor, type ThemeChoice } from "@/lib/theme";

type ThemeChoiceCtx = { choice: ThemeChoice; setChoice: (c: ThemeChoice) => void };
const Ctx = createContext<ThemeChoiceCtx | null>(null);

const ONE_YEAR = 60 * 60 * 24 * 365;

/**
 * The appearance choice and the Astryx root Theme it drives.
 *
 * The page's HTML is static and rendered for "system", so the first client render is
 * "system" too (the Theme's wrapper markup depends on the mode, and a mismatch there cannot
 * be suppressed). The reader's own choice is in the `rolefit-theme` cookie; the inline script
 * in <head> (THEME_INIT_SCRIPT) has already put it on <html> before first paint. Hydrating
 * as "system" makes the root Theme's layout effect take `data-theme` off <html> again, so
 * the choice is read back in a LAYOUT effect here: React flushes that update inside the
 * same commit, the Theme writes the forced mode back, and no frame is painted in between.
 * A passive effect would let one frame of the OS's mode through (tests/theme/theme-contract.spec.ts
 * watches every frame).
 *
 * Choosing writes the cookie, moves the Theme at once (it writes `data-theme` on <html>, or
 * removes it for System) and rewrites `<meta name="theme-color">`. Nothing asks the server:
 * no layout reads the cookie. The resolved light or dark mode is Astryx's `useTheme().mode`.
 *
 * A page restored from the back/forward cache is the old document as it was left: the head script
 * does not run again and nothing mounts, so the choice held here can be older than the cookie
 * (changed in another tab while this page sat in the cache). A `pageshow` whose `persisted` is
 * true is that restore: the cookie is read again, a change back to System included, and the
 * choice and `theme-color` follow it (Task M fix round 2, A3).
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [choice, setChoiceState] = useState<ThemeChoice>("system");

  useLayoutEffect(() => {
    const stored = readThemeChoice();
    // Not a derived value: it exists only in the browser, and the first render must match the static HTML.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (stored !== "system") setChoiceState(stored);
  }, []);

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      const stored = readThemeChoice();
      setChoiceState(stored);
      writeThemeColor(stored);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const setChoice = useCallback((next: ThemeChoice) => {
    document.cookie = `${THEME_COOKIE}=${next}; Max-Age=${ONE_YEAR}; Path=/; SameSite=Lax`;
    setChoiceState(next);
    writeThemeColor(next);
  }, []);

  const value = useMemo(() => ({ choice, setChoice }), [choice, setChoice]);
  return (
    <Ctx.Provider value={value}>
      <Theme theme={sunnyTheme} mode={choice}>{children}</Theme>
    </Ctx.Provider>
  );
}

export function useThemeChoice(): ThemeChoiceCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useThemeChoice must be used within ThemeProvider");
  return v;
}
