import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/VStack";
import { FactList, RowActions } from "@/components/workspaces/WorkspaceParts";
import type { CompanyExclusions } from "@/lib/rolefit/companyExclusions";

function count(n: number, one: string, many: string): string | null {
  return n === 0 ? null : `${n} ${n === 1 ? one : many}`;
}

/**
 * The structured search settings beside the memo (plan Task 1.8). They stay columns
 * with their own writers: the job-preferences page edits them through its existing
 * saveJobPreferences and saveCompanyFilters actions, so this shows them and links there.
 */
export function MemoStructured({ locations, exclusions }: { locations: string[]; exclusions: CompanyExclusions }) {
  const excluded = [
    count(exclusions.industries.length, "industry", "industries"),
    count(exclusions.sizes.length, "company size", "company sizes"),
    count(exclusions.redFlagCategories.length, "red-flag category", "red-flag categories"),
    count(exclusions.countries.length, "country", "countries"),
  ].filter((s): s is string => s !== null);
  return (
    <VStack gap={3}>
      <FactList
        facts={[
          { label: "Locations", value: locations.length > 0 ? locations.join("; ") : "None chosen yet" },
          { label: "Company filters", value: excluded.length > 0 ? `${excluded.join(", ")} excluded` : "No company filters" },
        ]}
      />
      <RowActions>
        <Button variant="secondary" href="/profile/job-preferences" label="Edit locations and company filters" />
        {/* Companies left the primary nav (plan Task 1.23); this is its entry point
            until the phase 3 cutover moves include/exclude into the memo (spec 8.3). */}
        <Button variant="secondary" href="/companies" label="Manage companies" />
      </RowActions>
    </VStack>
  );
}
