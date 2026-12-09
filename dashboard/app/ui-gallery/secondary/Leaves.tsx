"use client";

import { useState } from "react";
import { AgentSettings } from "@/components/admin/AgentSettings";
import { ClassificationJobsPanel } from "@/components/admin/ClassificationJobsPanel";
import { ClassificationLauncher } from "@/components/admin/ClassificationLauncher";
import { InviteGenerator } from "@/components/admin/InviteGenerator";
import { InviteSettings } from "@/components/admin/InviteSettings";
import { TenantsTable } from "@/components/admin/TenantsTable";
import type { ComponentProps } from "react";
import type { ClassificationJobRow } from "@/lib/classificationJobCodec";
import { useStubs } from "./HarnessStubs";

// The harness's client leaves: each is the real component with its stubbed actions, which it takes from the harness
// (a function cannot be passed from the server page). Their props are plain data, as the real pages pass.

export function TenantsLeaf(props: Pick<ComponentProps<typeof TenantsTable>, "rows" | "defaultAllowance">) {
  const { result } = useStubs();
  return <TenantsTable {...props} allowanceAction={result("setInviteAllowance")} overrideAction={result("setPlanOverride")} />;
}

export function InviteGeneratorLeaf() {
  const { createInvite } = useStubs();
  return <InviteGenerator action={createInvite as never} />;
}

export function InviteSettingsLeaf(props: Pick<ComponentProps<typeof InviteSettings>, "initialCompPlan" | "initialDefaultAllowance">) {
  const { result } = useStubs();
  return <InviteSettings {...props} action={result("saveInviteSettings")} />;
}

export function AgentSettingsLeaf(props: Pick<ComponentProps<typeof AgentSettings>, "initial">) {
  const { result } = useStubs();
  return <AgentSettings {...props} action={result("saveAgentSettings")} />;
}

export function LauncherLeaf(props: Pick<ComponentProps<typeof ClassificationLauncher>, "models" | "counts">) {
  const { launch } = useStubs();
  return <ClassificationLauncher {...props} launchAction={launch} />;
}

export function JobsLeaf({ initial }: { initial: ClassificationJobRow[] }) {
  const { record } = useStubs();
  const [jobs, setJobs] = useState(initial);
  return (
    <ClassificationJobsPanel
      initial={jobs}
      cancelAction={async (id) => {
        await record("cancelClassificationJob", [id]);
        setJobs((rows) => rows.map((job) => (job.id === id ? { ...job, status: "canceled" } : job)));
      }}
      loadJobs={async () => null}
    />
  );
}
