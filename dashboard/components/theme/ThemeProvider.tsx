"use client";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Theme } from "@astryxdesign/core/theme";
import { sunnyTheme } from "@/themes/sunny/built/sunny";
import { THEME_COOKIE, type ThemeChoice } from "@/lib/theme";

type ThemeChoiceCtx = { choice: ThemeChoice; setChoice: (c: ThemeChoice) => void };
const Ctx = createContext<ThemeChoiceCtx | null>(null);

const ONE_YEAR = 60 * 60 * 24 * 365;

/**
 * The appearance choice and the Astryx root Theme it drives. `initialChoice` is what the
 * root layout read from the `rolefit-theme` cookie, so the first client render matches the
 * server's. Choosing writes the cookie, moves the Theme at once (it writes `data-theme` on
 * `<html>`, or removes it for System), and asks the server to re-render the layout for
 * the new cookie, which keeps `<meta name="theme-color">` in step. The resolved light or
 * dark mode is Astryx's `useTheme().mode`.
 */
export function ThemeProvider({ initialChoice, children }: { initialChoice: ThemeChoice; children: React.ReactNode }) {
  const [choice, setChoiceState] = useState<ThemeChoice>(initialChoice);
  const router = useRouter();

  const setChoice = useCallback((next: ThemeChoice) => {
    document.cookie = `${THEME_COOKIE}=${next}; Max-Age=${ONE_YEAR}; Path=/; SameSite=Lax`;
    setChoiceState(next);
    router.refresh();
  }, [router]);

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
