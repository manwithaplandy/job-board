import type { ReactNode } from "react";
import { Link } from "@astryxdesign/core/Link";
import { safeHttpUrl } from "@/lib/rolefit/applyUrl";

/**
 * A job's posting link for the workspace pages. The URL comes from the database (scraped
 * ATS data); only an http: or https: URL becomes a link, otherwise the title renders as
 * plain text with the same id (rows use it as their accessible name).
 */
export function JobLink({ url, id, children }: { url: string; id?: string; children: ReactNode }) {
  const href = safeHttpUrl(url);
  if (href === null) return <span id={id}>{children}</span>;
  return (
    <span id={id} className="workspace-job-link">
      <Link href={href} target="_blank" rel="noopener noreferrer" isStandalone weight="semibold">
        {children}
      </Link>
    </span>
  );
}
