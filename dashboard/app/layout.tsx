import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Outfit } from "next/font/google";
import { parseThemeChoice, THEME_STORAGE_KEY } from "@/lib/theme";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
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
  // and hydration already agree with it.
  const choice = parseThemeChoice((await cookies()).get(THEME_STORAGE_KEY)?.value);
  const forced = choice === "system" ? undefined : choice;
  return (
    <html lang="en" className={outfit.variable} data-theme={forced} data-astryx-theme="sunny" data-astryx-scheme={forced}>
      <head>
        <meta name="theme-color" content="#f4f6fa" />
      </head>
      <body>
        <Providers initialChoice={choice}>
          {/* Global so background-generation completion toasts survive navigating
              away from the board (the poller + <Toaster/> live above every page).
              ThemeProvider wraps it so the toast pill's var(--token) colors resolve
              in the themed tree. */}
          <ThemeProvider>
            <GenerationToastProvider>{children}</GenerationToastProvider>
          </ThemeProvider>
        </Providers>
      </body>
    </html>
  );
}
