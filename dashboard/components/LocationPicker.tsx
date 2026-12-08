"use client";

import { useMemo, useRef, useState } from "react";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { Typeahead } from "@astryxdesign/core/Typeahead";
import type { SearchableItem, SearchSource } from "@astryxdesign/core/Typeahead";
import { VStack } from "@astryxdesign/core/VStack";

type LocationOption = { location: string; count: number };
type LocationItem = SearchableItem<number>;

// The most results the list shows (the list scrolls inside its popup).
const MAX_RESULTS = 50;

// Multi-select type-to-filter picker: an Astryx Typeahead that always holds no value (a
// pick is added to the list and the field empties) over removable Tokens. Selected values
// render from state, so they persist even if a value drops out of `options` because its
// jobs closed. The picks are submitted as a JSON string array in a hidden field: JSON, not
// CSV, because locations contain commas.
export function LocationPicker({
  name, options, defaultValue, id, ariaInvalid, ariaDescribedBy, error,
  // The picker owns its own visible label, the combobox's accessible name. Locations are
  // mandatory everywhere the picker is used (onboarding + /profile both reject an empty
  // selection), hence the default copy.
  label = "Locations to include (required — add \"Remote\" to include remote roles)",
  onSelectionChange,
}: {
  name: string;
  options: LocationOption[];
  defaultValue: string[];
  id?: string;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
  /** The field's error, shown (and announced) under the field; it also marks the field invalid. */
  error?: string;
  label?: string;
  onSelectionChange?: (selected: string[]) => void;
}) {
  const [selected, setSelected] = useState<string[]>(defaultValue);
  const hiddenRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = id ?? `location-picker-${name}`;

  // What the list offers: the options not yet chosen whose name contains the query
  // (case-insensitive), in the order given.
  const searchSource = useMemo<SearchSource<LocationItem>>(() => {
    const chosen = new Set(selected);
    const available = (query: string) => {
      const q = query.trim().toLowerCase();
      return options
        .filter((o) => !chosen.has(o.location))
        .filter((o) => !q || o.location.toLowerCase().includes(q))
        .slice(0, MAX_RESULTS)
        .map((o): LocationItem => ({ id: o.location, label: o.location, auxiliaryData: o.count }));
    };
    return { search: available, bootstrap: () => available("") };
  }, [options, selected]);

  const announceSelection = (next: string[]) => {
    if (!hiddenRef.current) return;
    hiddenRef.current.value = JSON.stringify(next);
    hiddenRef.current.dispatchEvent(new Event("input", { bubbles: true }));
  };

  const add = (loc: string) => {
    if (selected.includes(loc)) return;
    const next = [...selected, loc];
    setSelected(next);
    onSelectionChange?.(next);
    announceSelection(next);
  };
  const remove = (loc: string) => {
    const next = selected.filter((l) => l !== loc);
    if (next.length === selected.length) return;
    setSelected(next);
    onSelectionChange?.(next);
    announceSelection(next);
    // The Remove button is about to unmount; keep focus in the picker rather than on <body>.
    inputRef.current?.focus();
  };

  return (
    <VStack gap={2}>
      <input ref={hiddenRef} type="hidden" name={name} value={JSON.stringify(selected)} />
      <Typeahead<LocationItem>
        ref={inputRef}
        id={inputId}
        label={label}
        placeholder="Type to filter locations…"
        searchSource={searchSource}
        value={null}
        onChange={(item) => { if (item) add(item.id); }}
        hasEntriesOnFocus
        hasClear={false}
        maxMenuItems={MAX_RESULTS}
        debounceMs={0}
        emptySearchText="No matching locations"
        status={error ? { type: "error", message: error } : ariaInvalid ? { type: "error" } : undefined}
        aria-describedby={ariaDescribedBy}
        renderItem={(item) => (
          <HStack justify="between" align="center" gap={3} width="100%">
            <Text>{item.label}</Text>
            <Text color="secondary">{item.auxiliaryData as number}</Text>
          </HStack>
        )}
      />
      {selected.length > 0 && (
        <HStack as="ul" gap={2} wrap="wrap" role="list">
          {selected.map((loc) => (
            <HStack as="li" key={loc}>
              <Token label={loc} onRemove={() => remove(loc)} />
            </HStack>
          ))}
        </HStack>
      )}
    </VStack>
  );
}
