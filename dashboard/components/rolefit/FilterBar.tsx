"use client";

import { useId, useState } from "react";
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@astryxdesign/core/DropdownMenu";
import { Icon } from "@astryxdesign/core/Icon";
import { Popover } from "@astryxdesign/core/Popover";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Text } from "@astryxdesign/core/Text";
import type { BoardFilterState } from "@/lib/rolefit/filter";
import { atsLabel } from "@/lib/rolefit/ats";
import { COMPANY_SIZES, countryLabel, INDUSTRY_LABELS, type CompanySize } from "@/lib/companyMeta";
import { fmtPayRange } from "@/lib/rolefit/filter";
import { MENU_MAX_HEIGHT } from "@/components/ui/menuSize";
import { PayRangeSlider } from "@/components/rolefit/PayRangeSlider";

// Static filter definitions — mirrored from reference design renderVals()
const MATCH_DEFS: [number, string][] = [
  [0, "Any match"],
  [60, "60%+"],
  [75, "75%+"],
  [90, "90%+"],
];

const SORT_DEFS: [BoardFilterState["sort"], string][] = [
  ["match", "Best match"],
  ["pay", "Highest pay"],
  ["newest", "Newest"],
  ["az", "Company A–Z"],
];

const REMOTE_DEFS: [BoardFilterState["remote"], string][] = [
  ["all", "All"],
  ["remote", "Remote"],
  ["hybrid", "Hybrid"],
  ["onsite", "Onsite"],
];

interface MenuControl {
  name: string;
  openMenu: string | null;
  onMenuOpenChange: (name: string, isOpen: boolean) => void;
}

// The board owns which menu is open (its keyboard shortcuts stay quiet while one is), so each
// menu is controlled: Astryx reports opening and closing, and the board records it. Open and
// close are explicit (not a toggle), so a close reported after the board already closed the
// menu (a radio choice) cannot reopen it.
function menuState({ name, openMenu, onMenuOpenChange }: MenuControl) {
  return { isOpen: openMenu === name, onOpenChange: (next: boolean) => onMenuOpenChange(name, next) };
}

/** A filter's trigger: the theme's outline pill, on the soft highlight while its filter is on. */
function triggerButton(label: string, active: boolean, props: object) {
  return (
    <Button
      {...props}
      label={label}
      variant="secondary"
      size="sm"
      className="board-filters__trigger"
      data-active={active ? "" : undefined}
      endContent={<Icon icon={ChevronDown} />}
    />
  );
}

/**
 * A multi-select facet: an Astryx DropdownMenu of checkbox rows (each row toggles one value
 * and the menu stays open), with the value's job count at the row's end.
 */
function FacetMenu({
  control,
  label,
  menuLabel,
  count,
  width,
  alignment = "start",
  items,
  onToggle,
}: {
  control: MenuControl;
  label: string;
  /** The popup's own name (the old listbox's, "Filter by category"); the trigger keeps "Category". */
  menuLabel: string;
  count: number;
  width: number;
  alignment?: "start" | "end";
  items: { key: string; label: string; count: number; checked: boolean }[];
  onToggle: (key: string) => void;
}) {
  const { isOpen, onOpenChange } = menuState(control);
  return (
    <div className="board-filters__item">
      <DropdownMenu
        renderTrigger={(trigger) => triggerButton(`${label}${count ? ` · ${count}` : ""}`, count > 0, trigger)}
        aria-label={menuLabel}
        presentation="popover"
        isMenuOpen={isOpen}
        onOpenChange={onOpenChange}
        alignment={alignment}
        menuWidth={width}
        menuMaxHeight={MENU_MAX_HEIGHT}
      >
        {items.map((item) => (
          <DropdownMenuCheckboxItem
            key={item.key}
            label={item.label}
            value={item.checked}
            onChange={() => onToggle(item.key)}
            endContent={<Text type="supporting" color="secondary" hasTabularNumbers>{item.count}</Text>}
          />
        ))}
      </DropdownMenu>
    </div>
  );
}

/** A single-choice menu (Match, Sort): radio rows; choosing one closes the menu. */
function ChoiceMenu<V extends string | number>({
  control,
  label,
  groupLabel,
  active,
  width,
  alignment = "start",
  value,
  options,
  onChoose,
}: {
  control: MenuControl;
  label: string;
  groupLabel: string;
  active: boolean;
  width: number;
  alignment?: "start" | "end";
  value: V;
  options: [V, string][];
  onChoose: (value: V) => void;
}) {
  const { isOpen, onOpenChange } = menuState(control);
  return (
    <div className="board-filters__item">
      <DropdownMenu
        renderTrigger={(trigger) => triggerButton(label, active, trigger)}
        aria-label={groupLabel}
        presentation="popover"
        isMenuOpen={isOpen}
        onOpenChange={onOpenChange}
        alignment={alignment}
        menuWidth={width}
        menuMaxHeight={MENU_MAX_HEIGHT}
      >
        <DropdownMenuRadioGroup
          label={groupLabel}
          value={String(value)}
          onChange={(next) => {
            const chosen = options.find(([v]) => String(v) === next);
            if (chosen) onChoose(chosen[0]);
          }}
        >
          {options.map(([v, optionLabel]) => (
            <DropdownMenuRadioItem key={String(v)} value={String(v)} label={optionLabel} />
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenu>
    </div>
  );
}

export interface FilterBarProps {
  // Size of the active view's pool BEFORE search/facet filtering — the counter's
  // denominator, so Rejected/Applied read against their own totals (not the all-jobs total).
  totalInView: number;
  // Category/location counts, memoized by the board so they aren't recomputed per render.
  facets: {
    categories: Record<string, number>;
    locations: Record<string, number>;
    sources: Record<string, number>;
    industries: Record<string, number>;
    sizes: Record<string, number>;
    countries: Record<string, number>;
  };
  cats: string[];
  locs: string[];
  sources: string[];
  industries: string[];
  sizes: string[];
  countries: string[];
  remote: BoardFilterState["remote"];
  minFit: number;
  payMin: number;
  payMax: number | null;
  payIncludeUndisclosed: boolean;
  sort: BoardFilterState["sort"];
  openMenu: string | null;
  visibleCount: number;
  view?: "all" | "applied" | "rejected";
  appliedCount?: number;
  rejectedCount?: number;
  onToggleView?: (v: "all" | "applied" | "rejected") => void;
  /** A menu opened (`true`) or closed (`false`). */
  onMenuOpenChange: (name: string, isOpen: boolean) => void;
  onToggleCat: (cat: string) => void;
  onToggleLoc: (loc: string) => void;
  onToggleSource: (ats: string) => void;
  onToggleIndustry: (industry: string) => void;
  onToggleSize: (size: string) => void;
  onToggleCountry: (country: string) => void;
  onSetRemote: (r: BoardFilterState["remote"]) => void;
  onSetMinFit: (v: number) => void;
  onSetPayRange: (min: number, max: number | null) => void;
  onTogglePayUndisclosed: (next: boolean) => void;
  onSetSort: (s: BoardFilterState["sort"]) => void;
}

/**
 * The board's filter bar: one menu per facet, the Remote and status segmented controls, the
 * roles count and Sort. Above 760px the strip is always shown; at 760px and below it
 * collapses behind a "Filters" disclosure with the count beside it (board-layout.css).
 */
export function FilterBar({
  totalInView,
  facets,
  cats,
  locs,
  sources,
  industries,
  sizes,
  countries,
  remote,
  minFit,
  payMin,
  payMax,
  payIncludeUndisclosed,
  sort,
  openMenu,
  visibleCount,
  view,
  appliedCount,
  rejectedCount,
  onToggleView,
  onMenuOpenChange,
  onToggleCat,
  onToggleLoc,
  onToggleSource,
  onToggleIndustry,
  onToggleSize,
  onToggleCountry,
  onSetRemote,
  onSetMinFit,
  onSetPayRange,
  onTogglePayUndisclosed,
  onSetSort,
}: FilterBarProps) {
  const {
    categories,
    locations,
    sources: sourceCounts,
    industries: industryCounts,
    sizes: sizeCounts,
    countries: countryCounts,
  } = facets;

  // Ephemeral, per-mount disclosure state for the collapsed mobile summary — always
  // starts closed so the server HTML (collapsed) matches the initial client render and
  // the anon ISR twin / authed board hydrate without a flash. Deliberately NOT persisted
  // (no BoardFilterState / /api/board-filters involvement). Visibility is CSS-driven
  // (board-layout.css, ≤760px only); this state just reflects onto the container + toggle.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const stripId = useId();
  const control = (name: string): MenuControl => ({ name, openMenu, onMenuOpenChange });

  // Per-facet "active" booleans — the single source of truth shared by each trigger's
  // highlight AND the collapsed summary's active-facet count, so the two can never drift.
  // Every facet that carries a filter is counted; Sort and the Active/Applied view are
  // excluded on purpose (they reorder/scope the list, they don't filter it).
  const payActive = payMin > 0 || payMax !== null;
  const matchActive = minFit > 0;
  const remoteActive = remote !== "all";
  const activeFacetCount = [
    cats.length > 0, payActive, matchActive, locs.length > 0, sources.length > 0,
    industries.length > 0, sizes.length > 0, countries.length > 0, remoteActive,
  ].filter(Boolean).length;

  const payLabel = fmtPayRange(payMin, payMax);
  const matchLabel = MATCH_DEFS.find(([v]) => v === minFit)?.[1] ?? "";
  const sortLabel = SORT_DEFS.find(([v]) => v === sort)?.[1] ?? "Best match";

  const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label);
  const catItems = Object.entries(categories)
    .map(([key, count]) => ({ key, label: key, count, checked: cats.includes(key) }))
    .sort(byLabel);
  const locItems = Object.entries(locations)
    .map(([key, count]) => ({ key, label: key, count, checked: locs.includes(key) }))
    .sort(byLabel);
  const sourceItems = Object.entries(sourceCounts)
    .map(([key, count]) => ({ key, label: atsLabel(key), count, checked: sources.includes(key) }))
    .sort(byLabel);
  // Industry facet: humanized labels from the shared INDUSTRY_LABELS map (unrecognized
  // stored values fall back to the raw key), sorted by label.
  const industryItems = Object.entries(industryCounts)
    .map(([key, count]) => ({
      key,
      label: INDUSTRY_LABELS[key as keyof typeof INDUSTRY_LABELS] ?? key,
      count,
      checked: industries.includes(key),
    }))
    .sort(byLabel);
  // Size facet: ordered by the headcount bucket sequence (NOT alphabetical — "1001-5000"
  // must not sort before "11-50"); the synthetic "unknown" bucket renders as "Unknown".
  const sizeItems = Object.entries(sizeCounts)
    .map(([key, count]) => ({ key, label: key === "unknown" ? "Unknown" : key, count, checked: sizes.includes(key) }))
    .sort((a, b) => COMPANY_SIZES.indexOf(a.key as CompanySize) - COMPANY_SIZES.indexOf(b.key as CompanySize));
  // Country facet: Intl region names via countryLabel ("US" -> "United States"), sorted by label.
  const countryItems = Object.entries(countryCounts)
    .map(([key, count]) => ({ key, label: countryLabel(key), count, checked: countries.includes(key) }))
    .sort(byLabel);

  const pay = menuState(control("pay"));
  const roleCount = (extra: string): ReactNode => (
    <Text type="supporting" weight="bold" color="secondary" hasTabularNumbers role="status" aria-live="polite" className={extra}>
      {visibleCount} of {totalInView} roles
    </Text>
  );

  return (
    <div className="board-filters" data-filters-open={filtersOpen ? "" : undefined}>
      {/* Phone-only collapsed summary (board-layout.css shows it ≤760px, hides it above).
          Collapsed by default so the job list is the first thing on a phone; the strip below
          it stays in the DOM and is display:none'd while closed. */}
      <div className="board-filters__summary">
        <Button
          label={`Filters${activeFacetCount > 0 ? ` · ${activeFacetCount}` : ""}`}
          variant="secondary"
          aria-expanded={filtersOpen}
          aria-controls={stripId}
          onClick={() => setFiltersOpen((v) => !v)}
          endContent={<Icon icon={ChevronDown} />}
          className="board-filters__toggle"
        />
        {/* The roles count stays visible while collapsed. On a phone the strip's own count
            is hidden (board-layout.css), so exactly one live count is in the a11y tree; above
            760px this summary is display:none and the strip's count is the live one. */}
        {roleCount("board-filters__summary-count")}
      </div>
      <div className="board-filters__strip" id={stripId}>
        <FacetMenu control={control("category")} label="Category" menuLabel="Filter by category" count={cats.length} width={248} items={catItems} onToggle={onToggleCat} />

        <div className="board-filters__item">
          <Popover
            isOpen={pay.isOpen}
            onOpenChange={pay.onOpenChange}
            label="Filter by pay range"
            width={300}
            padding={4}
            content={
              <PayRangeSlider
                min={payMin}
                max={payMax}
                includeUndisclosed={payIncludeUndisclosed}
                onChange={onSetPayRange}
                onToggleUndisclosed={onTogglePayUndisclosed}
              />
            }
          >
            {triggerButton(`Pay${payLabel ? ` · ${payLabel}` : ""}`, payActive, {})}
          </Popover>
        </div>

        <ChoiceMenu
          control={control("match")}
          label={`Match${matchActive ? ` · ${matchLabel}` : ""}`}
          groupLabel="Filter by minimum match"
          active={matchActive}
          width={190}
          value={minFit}
          options={MATCH_DEFS}
          onChoose={onSetMinFit}
        />
        <FacetMenu control={control("location")} label="Location" menuLabel="Filter by location" count={locs.length} width={230} items={locItems} onToggle={onToggleLoc} />
        <FacetMenu control={control("source")} label="Source" menuLabel="Filter by source" count={sources.length} width={230} items={sourceItems} onToggle={onToggleSource} />
        <FacetMenu control={control("industry")} label="Industry" menuLabel="Filter by industry" count={industries.length} width={248} items={industryItems} onToggle={onToggleIndustry} />
        <FacetMenu control={control("size")} label="Size" menuLabel="Filter by company size" count={sizes.length} width={200} items={sizeItems} onToggle={onToggleSize} />
        <FacetMenu control={control("country")} label="Country" menuLabel="Filter by HQ country" count={countries.length} width={248} items={countryItems} onToggle={onToggleCountry} />

        <div className="board-filters__group">
          <Text type="supporting" weight="bold" color="secondary">Remote</Text>
          <SegmentedControl size="sm" label="Remote filter" value={remote} onChange={(value) => onSetRemote(value as BoardFilterState["remote"])}>
            {REMOTE_DEFS.map(([value, label]) => <SegmentedControlItem key={value} value={value} label={label} />)}
          </SegmentedControl>
        </div>

        {/* Applied/Rejected view toggles */}
        {onToggleView && (
          <div className="board-filters__group board-filters__views">
            <SegmentedControl size="sm" label="Job status view" value={view ?? "all"} onChange={(value) => onToggleView(value as "all" | "applied" | "rejected")}>
              <SegmentedControlItem value="all" label="Active" />
              <SegmentedControlItem value="applied" label={`Applied${appliedCount ? ` · ${appliedCount}` : ""}`} />
              {(rejectedCount ?? 0) > 0 && <SegmentedControlItem value="rejected" label={`Rejected · ${rejectedCount}`} />}
            </SegmentedControl>
          </div>
        )}

        <div className="board-filters__spacer" />

        {/* Result count — fixed, right-aligned slot so its width is constant regardless of the
            digit counts. Toggling Applied/Rejected changes totalInView (e.g. "247 of 6382" →
            "3 of 12"); without a reserved width that shifted the flex-wrap point and made the
            Sort control jump between rows. 128px comfortably fits "6382 of 6382 roles". */}
        {roleCount("board-filters__count")}

        <ChoiceMenu
          control={control("sort")}
          label={`Sort: ${sortLabel}`}
          groupLabel="Sort roles"
          active={false}
          width={188}
          alignment="end"
          value={sort}
          options={SORT_DEFS}
          onChoose={onSetSort}
        />
      </div>
    </div>
  );
}
