"use client";
import NextLink from "next/link";
import { Toaster } from "sonner";
import { LayerProvider } from "@astryxdesign/core/Layer";
import { LinkProvider } from "@astryxdesign/core/Link";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import type { ThemeChoice } from "@/lib/theme";

/**
 * The Astryx root: the appearance choice and the Sunny side theme in the mode the server
 * read from the `rolefit-theme` cookie (ThemeProvider), Next's Link for every Astryx link,
 * and the layer root that holds toasts (useAppToast). `initialChoice` "system" leaves
 * `<html>` without `data-theme`, so the theme's light-dark() values follow the OS in CSS
 * alone.
 *
 * Sonner's Toaster stays mounted, as it was in GenerationToastProvider, for the three
 * callers still on sonner (the agent's UndoToast and AgentChat, the admin
 * ClassificationLauncher) until their surfaces move to useAppToast; the final cleanup
 * task removes it and the dependency.
 */
export function Providers({ initialChoice, children }: { initialChoice: ThemeChoice; children: React.ReactNode }) {
  return (
    <ThemeProvider initialChoice={initialChoice}>
      <LinkProvider component={NextLink}>
        <LayerProvider>
          {children}
          {/* Bottom-right, clear of the board's own bottom-center toast/upsell stack.
              Styled as the board's dark action pill (see RolefitBoard's Undo toast);
              the description tint lives in globals.css ([data-sonner-toast]). */}
          <Toaster
            position="bottom-right"
            gap={8}
            toastOptions={{
              style: {
                background: "var(--toast-bg)",
                color: "var(--text-on-accent)",
                border: "none",
                borderRadius: "12px",
                boxShadow: "var(--shadow-toast)",
                fontSize: "13.5px",
                fontWeight: 600,
                fontFamily: "inherit",
              },
              actionButtonStyle: {
                background: "var(--accent)",
                color: "var(--text-on-accent)",
                fontWeight: 700,
              },
            }}
          />
        </LayerProvider>
      </LinkProvider>
    </ThemeProvider>
  );
}
