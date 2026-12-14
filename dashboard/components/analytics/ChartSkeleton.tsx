import { Card } from "@astryxdesign/core/Card";
import { Grid } from "@astryxdesign/core/Grid";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { VStack } from "@astryxdesign/core/VStack";

// Loading placeholder for the recharts-backed Trends and Breakdowns sections, which
// are code-split via next/dynamic (ssr:false) so the ~110KB-gz recharts bundle stays
// off the analytics first paint. It reserves roughly the real grid's vertical footprint
// — a card head plus a 240px chart body, matching Chart.tsx's ResponsiveContainer
// height — so streaming the real charts in doesn't shift the page. Purely decorative
// (aria-hidden); tokens carry both light and dark themes.
const CHART_BODY_HEIGHT = 240; // mirrors the ResponsiveContainer height in Chart.tsx

export function ChartSkeleton({ cards = 6 }: { cards?: number }) {
  return (
    // Single geometry-scope marker exempts the placeholder's inline block sizing from the
    // UI contract, the same way HBarCard scopes its data-driven bar geometry.
    <div aria-hidden="true" data-ui-contract-geometry-scope="chart loading placeholder geometry">
      <Grid columns={{ minWidth: 460, repeat: "fit" }} gap={4}>
        {Array.from({ length: cards }, (_, i) => (
          <Card key={i} padding={4}>
            <VStack gap={3}>
              <VStack gap={2}>
                <Skeleton width="48%" height={13} />
                <Skeleton width="72%" height={10} />
              </VStack>
              <Skeleton height={CHART_BODY_HEIGHT} radius={4} />
            </VStack>
          </Card>
        ))}
      </Grid>
    </div>
  );
}
