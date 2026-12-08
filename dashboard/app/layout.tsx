import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Outfit } from "next/font/google";
import { parseThemeChoice, THEME_COLOR, THEME_COOKIE } from "@/lib/theme";
import { GenerationToastProvider } from "@/components/generation/GenerationToastProvider";
import { Providers } from "./providers";
import "./globals.css";

const outfit = Outfit({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-outfit",
});

export const metadata: Metadata = {
  title: "Rolefit",
  description: "Open roles across tracked companies",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The appearance choice is a cookie, read here so the server paints the right mode:
  // "light" or "dark" forces it, anything else is "system" and leaves <html> without
  // data-theme so the theme's light-dark() values follow the OS. The attributes below are
  // the ones Astryx's root Theme writes on <html>, rendered on the server so first paint
  // and hydration already agree with it. The browser's theme-color follows the same rule:
  // one tag for a forced mode, a tag per OS scheme for System. Choosing in the appearance
  // toggle writes the cookie and refreshes this layout (components/theme/ThemeProvider).
  const choice = parseThemeChoice((await cookies()).get(THEME_COOKIE)?.value);
  const forced = choice === "system" ? undefined : choice;
  return (
    <html lang="en" className={outfit.variable} data-theme={forced} data-astryx-theme="sunny" data-astryx-scheme={forced}>
      <head>
        {forced ? (
          <meta name="theme-color" content={THEME_COLOR[forced]} />
        ) : (
          <>
            <meta name="theme-color" media="(prefers-color-scheme: light)" content={THEME_COLOR.light} />
            <meta name="theme-color" media="(prefers-color-scheme: dark)" content={THEME_COLOR.dark} />
          </>
        )}
      </head>
      <body>
        <Providers initialChoice={choice}>
          {/* Global so background-generation completion toasts survive navigating
              away from the board (the poller here, and the toast viewport in
              Providers, live above every page). */}
          <GenerationToastProvider>{children}</GenerationToastProvider>
        </Providers>
      </body>
    </html>
  );
}
