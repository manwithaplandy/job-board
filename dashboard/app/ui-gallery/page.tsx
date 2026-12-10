"use client";

import { useState, type ReactNode } from "react";
import { ArrowLeft, Check, ChevronDown, ChevronRight, Menu, Pencil, Search, Sparkle, Upload, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { FileInput } from "@astryxdesign/core/FileInput";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { AppearanceToggle } from "@/components/theme/AppearanceToggle";
import { TextAreaField, TextField } from "@/components/ui/FormFields";
import { BackLink, FormActions, PageHeader } from "@/components/ui/Navigation";
import { GalleryPage } from "./GalleryPage";

// The review gallery of the shared primitives, on Astryx parts: actions, icons, fields, cards and badges,
// navigation and page structure, in either appearance (the app's own toggle sits in the header).
const ICONS: [string, LucideIcon][] = [
  ["arrow-left", ArrowLeft], ["check", Check], ["chevron-down", ChevronDown], ["chevron-right", ChevronRight], ["close", X], ["edit", Pencil],
  ["menu", Menu], ["search", Search], ["sparkle", Sparkle], ["upload", Upload], ["warning", TriangleAlert],
];
const LEVELS = [{ value: "senior", label: "Senior" }, { value: "staff", label: "Staff" }];

function Section({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  return (
    <section id={id}>
      <Card padding={5}>
        <VStack gap={4}>
          <Heading level={2}>{title}</Heading>
          {children}
        </VStack>
      </Card>
    </section>
  );
}

export default function PrimitiveGallery() {
  const [view, setView] = useState("list");
  const [tab, setTab] = useState("overview");
  const [level, setLevel] = useState<string | undefined>("senior");
  const [file, setFile] = useState<File | File[] | null>(null);

  return (
    <GalleryPage data-gallery="rolefit-primitives">
      <PageHeader
        eyebrow="Phase 1 review fixture"
        title="Rolefit primitive gallery"
        description="Shared interaction, accessibility, density, and theme contracts in one reviewable surface."
        actions={<AppearanceToggle />}
      />
      <VStack gap={5}>
        <Section title="Actions">
          <HStack gap={3} vAlign="center" wrap="wrap">
            <Button variant="primary" label="Primary" />
            <Button variant="secondary" label="Secondary" />
            <Button variant="ghost" label="Ghost" />
            <Button variant="destructive" label="Destructive" />
          </HStack>
          <HStack gap={3} vAlign="center" wrap="wrap">
            <Button variant="secondary" size="sm" label="Small" />
            <Button variant="secondary" size="md" label="Medium" />
            <Button variant="secondary" size="lg" label="Large" />
            <Button variant="secondary" label="Disabled" isDisabled />
            <Button variant="secondary" label="Loading" isLoading />
          </HStack>
          <HStack gap={3} vAlign="center" wrap="wrap">
            <Button variant="secondary" href="#navigation" label="Button link" />
            <IconButton label="Edit example" icon={<Icon icon={Pencil} />} />
            <IconButton label="Close example" icon={<Icon icon={X} />} />
            <IconButton label="Delete example" icon={<Icon icon={X} />} variant="destructive" />
          </HStack>
        </Section>

        <Section title="Icons">
          <HStack gap={3} vAlign="center" wrap="wrap">
            {ICONS.map(([name, icon]) => <span className="gallery-icon" key={name} title={name}><Icon icon={icon} aria-label={name} /></span>)}
          </HStack>
        </Section>

        <Section title="Fields">
          <div className="gallery-grid">
            <TextField name="name" label="Full name" description="Visible on generated materials." defaultValue="Alex Morgan" />
            <Selector label="Seniority" options={LEVELS} value={level} onChange={(next) => setLevel(next ?? undefined)} />
            <TextField name="required-example" label="Required example" required status={{ type: "error", message: "Enter a value." }} />
            <FileInput label="Résumé" description="PDF or DOCX, up to 10 MB." accept=".pdf,.doc,.docx" value={file} onChange={setFile} />
          </div>
          <TextAreaField name="summary" label="Professional summary" rows={4} defaultValue="Product-minded engineer focused on useful, durable systems." />
        </Section>

        <Section title="Cards and badges">
          <div className="gallery-grid">
            <Card padding={4}>
              <HStack gap={3} vAlign="center" wrap="wrap">
                <Badge label="Neutral" />
                <Badge variant="highlight" label="New" />
                <Badge variant="success" label="Ready" />
                <Badge variant="warning" label="Review" />
                <Badge variant="error" label="Blocked" />
              </HStack>
            </Card>
            <Card padding={5}>
              <VStack gap={2}>
                <Text weight="bold">Card</Text>
                <Text as="p" color="secondary">Token-backed border, radius, spacing and surface.</Text>
              </VStack>
            </Card>
          </div>
        </Section>

        <Section title="Navigation" id="navigation">
          <VStack gap={4} hAlign="start">
            <BackLink href="#">All jobs</BackLink>
            <TabList aria-label="Gallery sections" value={tab} onChange={setTab}>
              <Tab value="overview" label="Overview" />
              <Tab value="details" label="Details" />
            </TabList>
            <SegmentedControl label="Result view" value={view} onChange={setView}>
              <SegmentedControlItem value="list" label="List" />
              <SegmentedControlItem value="board" label="Board" isDisabled />
              <SegmentedControlItem value="grid" label="Grid" />
            </SegmentedControl>
          </VStack>
        </Section>

        <Section title="Page structure">
          <PageHeader title="Job preferences" description="Tell Rolefit which opportunities belong in your queue." actions={<Button variant="secondary" label="Preview" />} />
          <FormActions>
            <Button variant="ghost" label="Cancel" />
            <Button variant="primary" label="Save changes" />
          </FormActions>
        </Section>
      </VStack>
    </GalleryPage>
  );
}
