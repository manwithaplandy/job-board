import type { Metadata } from "next";
import { Outfit } from "next/font/google";
import { THEME_COLOR, THEME_INIT_SCRIPT } from "@/lib/theme";
import { ENTRY_QUERY_INIT_SCRIPT } from "@/lib/entryQuery";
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

// This layout reads nothing from the request (no cookies(), no headers()): a read here makes
// every route under it dynamic, and main's #89 made /login, /signup, /reset-password and the
// gallery's state pages static so that viewing them invokes no function
// (app/staticLayout.test.ts is the tripwire; the build's route table is the proof).
//
// So the HTML is the same for every reader and is rendered for "system": <html> has no
// data-theme and the theme's light-dark() values follow the OS. A reader who chose Light or
// Dark has that in the `rolefit-theme` cookie; THEME_INIT_SCRIPT, inline in <head>, reads it
// with document.cookie before anything is painted and writes on <html> what Astryx's root
// Theme writes for a forced mode (data-theme, data-astryx-scheme), plus the browser's
// theme-color (one tag for a forced mode, a tag per OS scheme for System). Those attributes
// differ from the server's markup by design, hence suppressHydrationWarning on <html> alone.
// components/theme/ThemeProvider takes the choice over at hydration, before paint. With
// scripts off the page follows the OS, and <noscript> carries the two theme-color tags.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={outfit.variable} data-astryx-theme="sunny" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {/* An entry page whose query changes it is not painted until it is drawn for that query (lib/entryQuery.ts). */}
        <script dangerouslySetInnerHTML={{ __html: ENTRY_QUERY_INIT_SCRIPT }} />
        <noscript>
          <meta name="theme-color" media="(prefers-color-scheme: light)" content={THEME_COLOR.light} />
          <meta name="theme-color" media="(prefers-color-scheme: dark)" content={THEME_COLOR.dark} />
        </noscript>
      </head>
      <body>
        <Providers>
          {/* Global so background-generation completion toasts survive navigating
              away from the board (the poller here, and the toast viewport in
              Providers, live above every page). */}
          <GenerationToastProvider>{children}</GenerationToastProvider>
        </Providers>
      </body>
    </html>
  );
}
