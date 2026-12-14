"use client";

// One of every Astryx control the app uses, each tagged with a data-proof name, so
// tests/theme/theme-contract.spec.ts can read their computed styles in light and dark.
// Task 1 of docs/superpowers/plans/2026-12-07-astryx-sunny-side.md; its findings are in
// docs/superpowers/plans/2026-12-07-astryx-sunny-side-proof.md.
import { useState, type FormEvent } from "react";
import { Pencil } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Layout, LayoutContent } from "@astryxdesign/core/Layout";
import { Card } from "@astryxdesign/core/Card";
import { DateInput } from "@astryxdesign/core/DateInput";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuDivider, DropdownMenuGroup, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@astryxdesign/core/DropdownMenu";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Link } from "@astryxdesign/core/Link";
import { Markdown } from "@astryxdesign/core/Markdown";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Popover } from "@astryxdesign/core/Popover";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { RadioList, RadioListItem } from "@astryxdesign/core/RadioList";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { SelectableCard } from "@astryxdesign/core/SelectableCard";
import { Selector } from "@astryxdesign/core/Selector";
import { ResumeUploadField } from "@/components/rolefit/ResumeUploadField";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Typeahead, type SearchableItem } from "@astryxdesign/core/Typeahead";
import { Slider } from "@astryxdesign/core/Slider";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Switch } from "@astryxdesign/core/Switch";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useToast } from "@astryxdesign/core/Toast";
import { Token } from "@astryxdesign/core/Token";
import { TopNav, TopNavItem } from "@astryxdesign/core/TopNav";
import { VStack } from "@astryxdesign/core/VStack";
import { useTheme } from "@astryxdesign/core/theme";
import { AppearanceToggle } from "@/components/theme/AppearanceToggle";
import { MENU_MAX_HEIGHT } from "@/components/ui/menuSize";
import { Alert } from "@/components/ui/SystemStates";
import { RangeSlider } from "@/components/ui/RangeSlider";
import { useResumeExtractStandIn } from "../GallerySeal";

const MARKDOWN = `## Why this role fits

- Remote-first team
- Strong **TypeScript** match

| Skill | Match |
| --- | --- |
| React | Strong |
| Postgres | Partial |

Run \`npm test\` before you apply, and read [the posting](https://example.com/job).`;

const LEVELS = [
  { value: "junior", label: "Junior" },
  { value: "senior", label: "Senior" },
];

/** The mode Astryx resolved (light or dark), for the spec. */
const LOCATIONS: SearchableItem[] = [{ id: "london", label: "London" }, { id: "ny", label: "New York, NY" }];
const LOCATION_SOURCE = {
  search: (query: string) => LOCATIONS.filter((item) => item.label.toLowerCase().includes(query.trim().toLowerCase())),
  bootstrap: () => LOCATIONS,
};

function ResolvedMode() {
  const { mode } = useTheme();
  return <Text data-proof="resolved-mode">Resolved mode: {mode}</Text>;
}

/** Fourteen rows: more than the menu's cap, so it scrolls. */
const LONG_MENU = Array.from({ length: 14 }, (_, i) => `Option ${i + 1}`);

export default function ThemeProofPage() {
  const showToast = useToast();
  // The résumé field below posts a chosen file to the extract route itself; on this page the gallery answers it.
  useResumeExtractStandIn();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [text, setText] = useState("");
  const [notes, setNotes] = useState("");
  const [choice, setChoice] = useState<string | undefined>("junior");
  const [checked, setChecked] = useState(true);
  const [on, setOn] = useState(true);
  const [view, setView] = useState("list");
  const [tab, setTab] = useState("roles");
  const [selected, setSelected] = useState(true);
  const [tokenShown, setTokenShown] = useState(true);
  const [title, setTitle] = useState("");
  const [level, setLevel] = useState<string | undefined>(undefined);
  const [formOutput, setFormOutput] = useState("");
  const [arrangement, setArrangement] = useState("hybrid");
  const [salary, setSalary] = useState(60);
  const [band, setBand] = useState<[number, number]>([200, 800]);
  const [score, setScore] = useState<number | null>(72);
  const [fit, setFit] = useState<number | null>(70);
  const [date, setDate] = useState<Parameters<typeof DateInput>[0]["value"]>("2026-12-09");
  const [where, setWhere] = useState("all");

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormOutput(JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))));
  };

  const toastWithUndo = () => {
    const dismiss = showToast({
      body: "Role archived",
      isAutoHide: false,
      endContent: <Button data-proof="toast-undo" label="Undo" variant="ghost" onClick={() => dismiss()} />,
    });
  };

  return (
    <main data-proof="page">
      <VStack gap={6} padding={6} maxWidth={880}>
        <Heading level={1}>Theme proof</Heading>
        <div data-proof="appearance">
          <AppearanceToggle />
        </div>
        <ResolvedMode />

        <Card>
          <VStack gap={4}>
            <Heading level={2}>Actions</Heading>
            <HStack gap={2} wrap="wrap" vAlign="center">
              <Button data-proof="button-primary" variant="primary" label="Save role" />
              <Button data-proof="button-secondary" variant="secondary" label="Secondary" />
              <Button data-proof="button-ghost" variant="ghost" label="Ghost" />
              <Button data-proof="button-destructive" variant="destructive" label="Delete" />
              <Button data-proof="button-loading" variant="secondary" label="Saving…" isLoading />
              <IconButton data-proof="icon-button" label="Edit role" icon={<Icon icon={Pencil} />} />
              <Link data-proof="link" href="/ui-gallery" isStandalone>Back to the gallery</Link>
              <Link data-proof="link-short" href="/terms" isStandalone>Terms</Link>
            </HStack>
            <Text data-proof="inline-text">
              A link inside running text, such as <Link data-proof="link-inline" data-reading="" href="/ui-gallery">the gallery</Link>, keeps the line&apos;s height.
            </Text>
          </VStack>
        </Card>

        <Card>
          <VStack gap={4}>
            <Heading level={2}>Fields</Heading>
            <TextInput data-proof="text-input" label="Company" value={text} onChange={setText} />
            <TextArea data-proof="text-area" label="Notes" value={notes} onChange={setNotes} />
            <Selector data-proof="selector" label="Seniority" options={LEVELS} value={choice} onChange={(v) => setChoice(v ?? undefined)} />
            <div data-proof="file-upload"><ResumeUploadField onExtracted={() => {}} /></div>
            <Typeahead<SearchableItem> data-proof="typeahead" label="Location" placeholder="Type to filter" searchSource={LOCATION_SOURCE} value={null} onChange={() => {}} hasEntriesOnFocus debounceMs={0} />
            {/* A chosen value: the Typeahead shows it as a token whose label is a button. The app never turns on the
                Typeahead's own clear button (ModelPicker draws its own 44px IconButton), so none is drawn here. */}
            <Typeahead<SearchableItem> data-proof="typeahead-selected" label="Chosen value" searchSource={LOCATION_SOURCE} value={{ id: "london", label: "London" }} onChange={() => {}} hasClear={false} debounceMs={0} />
            {/* A number with a value and its clear button (the admin pages' allowance and limit fields). */}
            <div data-proof="number-input"><NumberInput label="Score" description="0–100" value={score} onChange={(v) => setScore(v)} min={0} max={100} hasClear width={140} /></div>
            {/* The number and date fields as the Browse-all filter and the tracker use them (Task 8 fix round 1):
                their focus border and ring are the interaction colour, and the date's calendar button is a 44px target. */}
            <div data-proof="number-plain"><NumberInput label="Minimum fit" value={fit} onChange={(v) => setFit(v)} min={0} max={100} isIntegerOnly width={200} /></div>
            <div data-proof="date-input"><DateInput label="Next step on" format="system_date" value={date} onChange={(v) => setDate(v)} hasClear width={240} /></div>
            {/* Toggles that are on, as on the companies page: Include pressed is the soft highlight with a check; Exclude pressed is the destructive fill. */}
            <HStack gap={2} wrap="wrap" data-proof="toggles">
              <Button variant="secondary" label="Include" aria-pressed="true" data-proof="toggle-include-on" />
              <Button variant="destructive" label="Exclude" aria-pressed="true" data-proof="toggle-exclude-on" />
              <Button variant="secondary" label="Include" aria-pressed="false" data-proof="toggle-include-off" />
              {/* The other variants a toggle can take (the board's History is a ghost one). */}
              <Button variant="ghost" label="History" aria-pressed="true" data-proof="toggle-ghost-on" />
              <Button variant="ghost" label="History" aria-pressed="false" data-proof="toggle-ghost-off" />
              <Button variant="primary" label="Pinned" aria-pressed="true" data-proof="toggle-primary-on" />
              <Button variant="primary" label="Pinned" aria-pressed="false" data-proof="toggle-primary-off" />
            </HStack>
            {/* A tooltip on the inverse surface (Task 8 fix round 4): the reading sweep opens it and reads its text. */}
            <div data-proof="tooltip">
              <Tooltip content="A hint about this button" placement="above"><Button data-proof="tooltip-trigger" variant="secondary" label="Hover for a hint" /></Tooltip>
            </div>
            {/* A dialog with its header (Task 8 fix round 4): the reading sweep opens it. */}
            <div data-proof="dialog">
              <Button data-proof="dialog-trigger" variant="secondary" label="Open dialog" onClick={() => setDialogOpen(true)} />
              <Dialog isOpen={dialogOpen} onOpenChange={setDialogOpen} width={440}>
                <Layout
                  header={<DialogHeader title="A dialog" onOpenChange={setDialogOpen} />}
                  content={<LayoutContent><Text as="p">Text inside the dialog.</Text></LayoutContent>}
                />
              </Dialog>
            </div>
            <div data-proof="collapsible"><Collapsible defaultIsOpen={false} trigger="More options"><Text as="p">Hidden until opened.</Text></Collapsible></div>
            <RadioList data-proof="radio-list" label="Arrangement" value={arrangement} onChange={setArrangement}>
              <RadioListItem value="remote" label="Remote" />
              <RadioListItem value="hybrid" label="Hybrid" />
            </RadioList>
            <Slider data-proof="slider" label="Minimum salary" value={salary} onChange={setSalary} />
            {/* A two-thumb range (the board's pay filter, Task 6): each thumb is a 44px target. */}
            {/* 0 to 1000 in single steps, so a spec can set the thumbs any number of pixels apart. */}
            <div data-proof="slider-range"><RangeSlider label="Salary band" value={band} onChange={setBand} min={0} max={1000} /></div>
            <CheckboxInput data-proof="checkbox" label="Remote only" value={checked} onChange={setChecked} />
            <Switch data-proof="switch" label="Email me new roles" value={on} onChange={setOn} />
          </VStack>
        </Card>

        <Card>
          <VStack gap={4}>
            <Heading level={2}>Navigation and selection</Heading>
            <SegmentedControl data-proof="segmented-control" label="View" value={view} onChange={setView}>
              <SegmentedControlItem value="list" label="List" />
              <SegmentedControlItem value="board" label="Board" />
            </SegmentedControl>
            {/* A one-word segment as short as the board's "All" (Task 6): 44px wide too. */}
            <SegmentedControl data-proof="segmented-short" label="Where" value={where} onChange={setWhere}>
              <SegmentedControlItem value="all" label="All" />
              <SegmentedControlItem value="remote" label="Remote" />
            </SegmentedControl>
            {/* A popover (the board's pay filter): its fallback Close button, shown on keyboard focus, is 44px. */}
            <Popover label="Popover proof" content={<Button label="Inside the popover" variant="secondary" />}>
              <Button data-proof="popover-trigger" label="Open popover" variant="secondary" />
            </Popover>
            <TabList data-proof="tab-list" value={tab} onChange={setTab}>
              <Tab data-proof="tab-selected" value="roles" label="Roles" />
              <Tab value="companies" label="Companies" />
            </TabList>
            {/* The header's destinations (AppHeader): pill items, the current one on the soft highlight. */}
            <TopNav data-proof="top-nav" label="Proof destinations">
              <TopNavItem data-proof="top-nav-selected" href="/ui-gallery/theme-proof" label="Agent" isSelected />
              <TopNavItem href="/ui-gallery" label="Shortlist" />
            </TopNav>
            {/* The header's AccountMenu as built: an avatar trigger, a titled group of five rows,
                a divider and Sign out. Then a long menu, which scrolls inside its own box. */}
            <HStack gap={2} vAlign="center">
              <DropdownMenu
                menuMaxHeight={MENU_MAX_HEIGHT}
                renderTrigger={(trigger) => (
                  <IconButton {...trigger} data-proof="dropdown-trigger" label="Account menu" variant="avatar" icon={<Text weight="bold" color="inherit">S</Text>} />
                )}
              >
                <DropdownMenuGroup title="sam@example.com">
                  {["Profile", "Billing", "Feedback", "Invite", "Admin"].map((label) => <DropdownMenuItem key={label} label={label} onClick={() => {}} />)}
                </DropdownMenuGroup>
                <DropdownMenuDivider />
                <DropdownMenuItem label="Sign out" onClick={() => {}} />
              </DropdownMenu>
              <DropdownMenu menuMaxHeight={MENU_MAX_HEIGHT} button={{ label: "Long menu", variant: "secondary" }}>
                {LONG_MENU.map((label) => <DropdownMenuItem key={label} label={label} onClick={() => {}} />)}
              </DropdownMenu>
              {/* The board's filter menus (Task 6): a checked checkbox row and a chosen radio row. */}
              <DropdownMenu menuMaxHeight={MENU_MAX_HEIGHT} button={{ label: "Filter menu", variant: "secondary" }}>
                <DropdownMenuCheckboxItem label="Engineering" value onChange={() => {}} />
                <DropdownMenuCheckboxItem label="Design" value={false} onChange={() => {}} />
                <DropdownMenuDivider />
                <DropdownMenuRadioGroup label="Sort roles" value="match" onChange={() => {}}>
                  <DropdownMenuRadioItem value="match" label="Best match" />
                  <DropdownMenuRadioItem value="pay" label="Highest pay" />
                </DropdownMenuRadioGroup>
              </DropdownMenu>
            </HStack>
            <SelectableCard data-proof="selectable-card" label="Senior engineer at Acme" isSelected={selected} onChange={setSelected}>
              <span data-proof="selectable-card-text">Senior engineer at Acme</span>
            </SelectableCard>
            <HStack gap={2} wrap="wrap" vAlign="center">
              <Badge data-proof="badge" label="New" />
              {tokenShown ? <Token data-proof="token" label="TypeScript" onRemove={() => setTokenShown(false)} /> : null}
            </HStack>
            {/* Every badge tone the app uses (Task 8 fix round 3): the neutral one took the neutral theme's greys.
                The palette sweep (tests/theme/paletteSweep.ts) reads them with the alerts below. */}
            <HStack gap={2} wrap="wrap" vAlign="center" data-proof="badge-variants">
              {(["neutral", "info", "highlight", "success", "warning", "error"] as const).map((variant) => (
                <Badge key={variant} variant={variant} label={variant} data-proof={`badge-${variant}`} />
              ))}
            </HStack>
            <VStack gap={2} data-proof="alerts">
              {(["info", "success", "warning", "danger"] as const).map((tone) => (
                <Alert key={tone} tone={tone}>{`A ${tone} message`}</Alert>
              ))}
            </VStack>
            {/* Badges and their text (Task 7 fix round 3): one line in a wide container; one long
                word with room, and without; several words wrapping in a narrow box; a badge in a
                non-wrapping row beside text. */}
            <div data-proof="badge-wide" data-ui-contract-geometry="a fixed container width for the badge test" style={{ width: 600 }}><Badge label="Kubernetes operators" /></div>
            <div data-proof="badge-word-room" data-ui-contract-geometry="a fixed container width for the badge test" style={{ width: 400 }}><Badge label="Supercalifragilisticexpialidocious" /></div>
            <div data-proof="badge-word-tight" data-ui-contract-geometry="a fixed container width for the badge test" style={{ width: 120 }}><Badge label="Supercalifragilisticexpialidocious" /></div>
            <div data-proof="badge-wrapped" data-ui-contract-geometry="a fixed container width for the badge test" style={{ width: 180 }}><Badge label="Production experience operating multi-region clusters" /></div>
            <div data-proof="badge-row" data-ui-contract-geometry="a fixed container width for the badge test" style={{ width: 600 }}>
              <HStack gap={2} vAlign="center"><Text>Skill gaps</Text><Badge label="Bazel remote execution" /><Text>and a long sentence beside it</Text></HStack>
            </div>
            <ProgressBar data-proof="progress-bar" label="Profile complete" value={60} />
            <HStack gap={2} vAlign="center">
              <Spinner data-proof="spinner" />
              <Text>Loading roles</Text>
            </HStack>
          </VStack>
        </Card>

        <Card>
          <VStack gap={4}>
            <Heading level={2}>Feedback</Heading>
            <HStack gap={2}>
              <Button data-proof="toast-trigger" label="Archive with undo" onClick={toastWithUndo} />
            </HStack>
            <div data-proof="markdown">
              <Markdown>{MARKDOWN}</Markdown>
            </div>
          </VStack>
        </Card>

        <Card>
          <form data-proof="form" onSubmit={onSubmit}>
            <VStack gap={4}>
              <Heading level={2}>Form</Heading>
              <TextInput label="Title" htmlName="title" value={title} onChange={setTitle} />
              <Selector label="Level" htmlName="level" options={LEVELS} value={level} onChange={(v) => setLevel(v ?? undefined)} />
              <HStack gap={2}>
                <Button data-proof="form-submit" type="submit" label="Submit" />
              </HStack>
              <output data-proof="form-output">{formOutput}</output>
            </VStack>
          </form>
        </Card>
      </VStack>
    </main>
  );
}
