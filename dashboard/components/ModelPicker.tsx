"use client";

import { useMemo, useRef } from "react";
import { X } from "lucide-react";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Text } from "@astryxdesign/core/Text";
import { Typeahead } from "@astryxdesign/core/Typeahead";
import type { SearchableItem, SearchSource } from "@astryxdesign/core/Typeahead";
import { VStack } from "@astryxdesign/core/VStack";
import { useSectionValue } from "@/components/profile/SectionFormShell";
import { filterModels, type ORModel } from "@/lib/openrouter";

type ModelItem = SearchableItem<ORModel>;

// The most models the list shows (it scrolls inside its popup).
const MAX_RESULTS = 50;

// Type-to-filter model picker: an Astryx Typeahead over the OpenRouter catalogue (the curated
// models until you type), the chosen id shown as the field's value. The stored id is a hidden
// field, so a form posts `name` whatever the visible field shows; nothing chosen is the
// default model, shown as the placeholder and stored as "".
export function ModelPicker({
  label, name, models, curated, defaultValue, placeholder, hint,
  id, ariaInvalid, ariaDescribedBy, error,
}: {
  label: string;
  name: string;
  models: ORModel[];
  curated: string[];
  defaultValue: string | null;
  placeholder: string;
  hint?: string;
  id?: string;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
  /** The field's error, shown (and announced) under the field; it also marks the field invalid. */
  error?: string;
}) {
  const [selected, setSelected] = useSectionValue(defaultValue ?? "", (saved) => saved[0] ?? "", name);
  const hiddenRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = id ?? `model-picker-${name}`;

  const searchSource = useMemo<SearchSource<ModelItem>>(() => {
    const results = (query: string) => filterModels(models, curated, query).slice(0, MAX_RESULTS)
      .map((m): ModelItem => ({ id: m.id, label: m.name, auxiliaryData: m }));
    return { search: results, bootstrap: () => results("") };
  }, [models, curated]);

  const commitSelection = (value: string) => {
    if (hiddenRef.current) {
      hiddenRef.current.value = value;
      hiddenRef.current.dispatchEvent(new Event("input", { bubbles: true }));
    }
    setSelected(value);
  };

  return (
    <VStack
      gap={2}
      // Enter in an OPEN list must never fall through to implicit form submission (which
      // would save the whole profile mid-edit): the list takes the key, then this keeps the
      // browser from submitting.
      onKeyDown={(event) => {
        if (event.key === "Enter" && (event.target as HTMLElement).getAttribute("aria-expanded") === "true") event.preventDefault();
      }}
    >
      <input ref={hiddenRef} type="hidden" name={name} value={selected} />
      <HStack gap={2} align="end">
        <Typeahead<ModelItem>
          ref={inputRef}
          id={inputId}
          label={label}
          description={hint}
          width="100%"
          placeholder={`Default: ${placeholder}`}
          searchSource={searchSource}
          // A saved id the catalogue no longer lists still shows, as its id.
          value={selected ? { id: selected, label: selected } : null}
          onChange={(item) => commitSelection(item ? item.id : "")}
          hasEntriesOnFocus
          hasClear={false}
          minQueryLength={0}
          maxMenuItems={MAX_RESULTS}
          debounceMs={0}
          emptySearchText="No matching models"
          status={error ? { type: "error", message: error } : ariaInvalid ? { type: "error" } : undefined}
          aria-describedby={ariaDescribedBy}
          renderItem={(item) => (
            <HStack gap={2} align="center" wrap="wrap">
              <Text>{item.label}</Text>
              <Text color="secondary">{item.id}</Text>
            </HStack>
          )}
        />
        {selected && (
          <IconButton
            label="Clear model (use default)"
            icon={<Icon icon={X} />}
            variant="ghost"
            onClick={() => {
              commitSelection("");
              // The button is about to unmount; focus goes to the field, not <body>.
              inputRef.current?.focus();
            }}
          />
        )}
      </HStack>
    </VStack>
  );
}
