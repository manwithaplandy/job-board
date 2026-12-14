"use client";

import { usePathname, useRouter } from "next/navigation";
import { Center } from "@astryxdesign/core/Center";
import { Selector } from "@astryxdesign/core/Selector";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { VStack } from "@astryxdesign/core/VStack";

export const PROFILE_SECTIONS = [
  ["Profile", "/profile"],
  ["Job preferences", "/profile/job-preferences"],
  ["Résumé & experience", "/profile/resume"],
  ["Application details", "/profile/application-details"],
  ["Application personalization", "/profile/application-personalization"],
  ["Advanced", "/profile/advanced"],
  ["Account", "/profile/account"],
] as const;

const OPTIONS = PROFILE_SECTIONS.map(([label, href]) => ({ value: href, label }));
// Link tabs navigate through their href; the strip's own change event has nothing to add.
const followHref = () => {};

/**
 * The profile settings sections: link tabs (a navigation landmark marking the current
 * section) above 760px, one section selector below it (components/shell/shell-layout.css).
 */
export function ProfileSectionNav() {
  const pathname = usePathname();
  const router = useRouter();
  const current = PROFILE_SECTIONS.some(([, href]) => href === pathname) ? pathname : "/profile";

  return (
    <Center axis="horizontal" paddingBlockEnd={6}>
      <VStack width="100%" maxWidth="var(--content-workspace)">
        <div className="shell-section-links">
          <TabList aria-label="Profile settings" value={pathname} onChange={followHref}>
            {PROFILE_SECTIONS.map(([label, href]) => <Tab key={href} value={href} href={href} label={label} />)}
          </TabList>
        </div>
        <div className="shell-section-select">
          <Selector label="Profile section" options={OPTIONS} value={current} onChange={(href) => router.push(href)} />
        </div>
      </VStack>
    </Center>
  );
}
