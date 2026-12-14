"use client";

import { useRef, useState, useTransition } from "react";
import { Check } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { Card } from "@astryxdesign/core/Card";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import type { CompanyBrowseRow } from "@/lib/types";
import { redFlagLabel } from "@/lib/redFlags";
import { INDUSTRY_LABELS, countryLabel } from "@/lib/companyMeta";
import { Announce, ArmedButton } from "@/components/rolefit/detailControls";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import "@/components/workspaces/workspace-layout.css";
import "./companies-layout.css";

// A card on the /companies browse surface. The facts (industry / size / country / red flags
// / tech tags / about) are the GLOBAL company classification; the Include/Exclude state is
// the VIEWER's own override (override_verdict, null = no override yet).
export function CompanyCard({
  company, override, onActed,
}: {
  company: CompanyBrowseRow;
  override: (companyId: number, verdict: "include" | "exclude") => Promise<void>;
  /** Called as an override starts, so the list can keep focus when the refresh removes this card. */
  onActed?: () => void;
}) {
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);
  const verdict = company.override_verdict; // "include" | "exclude" | null — the viewer's own
  const classified = company.classified_at != null;

  const industryLabel = company.industry
    ? INDUSTRY_LABELS[company.industry as keyof typeof INDUSTRY_LABELS] ?? company.industry
    : null;
  const facts = [
    industryLabel,
    company.size && company.size !== "unknown" ? company.size : null,
    // Omit the country sentinel like the size sentinel — seeded rows start hq_country
    // 'unknown', and a bare "Unknown" badge conveys nothing (and collides with the
    // industry "Unknown" label).
    company.hq_country && company.hq_country !== "unknown" ? countryLabel(company.hq_country) : null,
  ].filter((f): f is string => Boolean(f));

  const act = (v: "include" | "exclude") => {
    // One change at a time: a second press while one is in flight does nothing.
    if (inFlight.current) return;
    inFlight.current = true;
    onActed?.();
    // Cleared at the press, outside the transition (which commits with its end), so a second failure inserts a new
    // alert and is announced again.
    setFailed(false);
    start(async () => {
      try {
        await override(company.id, v);
      } catch {
        setFailed(true);
      } finally {
        inFlight.current = false;
      }
    });
  };

  return (
    <div data-workspace-row={`company:${company.id}`} tabIndex={-1} className="company-card" data-company-card>
      <Card padding={4}>
        <VStack gap={3}>
          <HStack align="start" gap={2} wrap="wrap">
            <Text as="div" weight="bold" className="company-card__name">{company.name}</Text>
            {verdict && (
              <Badge
                variant={verdict === "include" ? "success" : "error"}
                label={`${verdict === "include" ? "Included" : "Excluded"} · you`}
                className="workspace-chip"
              />
            )}
            {!classified && <Badge variant="warning" label="Not yet classified" className="workspace-chip" />}
            <Text type="supporting" className="company-card__meta">
              {company.ats} · {company.token}
            </Text>
          </HStack>
          {(facts.length > 0 || (company.red_flags?.length ?? 0) > 0) && (
            <HStack gap={2} wrap="wrap">
              {facts.map((f, i) => (
                <Badge key={`fact-${i}`} variant="highlight" label={f} />
              ))}
              {(company.red_flags ?? []).map((rf, i) => (
                <Badge key={`flag-${i}`} variant="error" label={redFlagLabel(rf)} />
              ))}
            </HStack>
          )}
          {company.about && (
            <Text as="p" type="supporting" className="workspace-plain-text">
              {company.about}
            </Text>
          )}
          {(company.tech_tags?.length ?? 0) > 0 && (
            <HStack gap={2} wrap="wrap">
              {(company.tech_tags ?? []).map((t, i) => (
                <Badge key={`tag-${i}`} label={t} />
              ))}
            </HStack>
          )}
          <HStack gap={2} wrap="wrap" className="company-card__actions">
            <ArmedButton
              variant="secondary"
              label="Include"
              aria-pressed={verdict === "include"}
              icon={verdict === "include" ? <Icon icon={Check} size="sm" /> : undefined}
              isDisabled={pending}
              onClick={() => act("include")}
            />
            <ArmedButton
              variant={verdict === "exclude" ? "destructive" : "secondary"}
              label="Exclude"
              aria-pressed={verdict === "exclude"}
              icon={verdict === "exclude" ? <Icon icon={Check} size="sm" /> : undefined}
              isDisabled={pending}
              onClick={() => act("exclude")}
            />
            <Announce>{pending ? "Saving" : ""}</Announce>
          </HStack>
          {failed && <InlineAlert>That change could not be saved. Try again.</InlineAlert>}
        </VStack>
      </Card>
    </div>
  );
}
