import type { ReactNode } from "react";
import { Card } from "@astryxdesign/core/Card";
import { SizeProvider } from "@astryxdesign/core/SizeContext";
import { VStack } from "@astryxdesign/core/VStack";
import { AdminNav, type AdminSection as Section } from "./AdminNav";
import "./admin-layout.css";

/**
 * An admin console's page body: the sub-nav, then the console's sections, in the page column. The app shell
 * supplies the page's one main landmark; the compact density of the tables and forms is set once, here.
 */
export function AdminPage({ active, children }: { active: Section; children: ReactNode }) {
  return (
    <SizeProvider value="sm">
      <div className="admin-page">
        <VStack gap={4} className="admin-column">
          <AdminNav active={active} />
          {children}
        </VStack>
      </div>
    </SizeProvider>
  );
}

/** One section of a console: a card holding its title block and its content. */
export function AdminSection({ children }: { children: ReactNode }) {
  return (
    <Card padding={5}>
      <VStack gap={4}>{children}</VStack>
    </Card>
  );
}
