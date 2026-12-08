import type { ReactNode } from "react";
import { VStack } from "@astryxdesign/core/VStack";
import { SlimHeader } from "@/components/rolefit/SlimHeader";
import { SettingsNav } from "@/components/profile/SettingsNav";
import { AppShell } from "@/components/shell/AppShell";
import { requireUserId } from "@/lib/auth";
import "@/components/profile/profile-layout.css";

export default async function ProfileLayout({ children }: { children: ReactNode }) {
  await requireUserId();
  return (
    <AppShell header={<SlimHeader current="profile" />}>
      <VStack className="profile-page">
        <SettingsNav />
        {children}
      </VStack>
    </AppShell>
  );
}
