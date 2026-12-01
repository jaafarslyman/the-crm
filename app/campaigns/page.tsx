import type { Metadata } from "next";
import { redirect } from "next/navigation";
import AppShell from "@/components/nav/app-shell";
import CampaignsPage, {
  type CampaignSummary,
} from "@/components/campaigns/campaigns-page";
import { listLeadGroups } from "@/lib/groups";
import type { LeadColumn } from "@/lib/leads";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Filtration campaigns",
};

type CampaignRow = {
  id: string;
  name: string;
  status: CampaignSummary["status"];
  total: number;
  processed: number;
  failed: number;
  created_at: string;
  group: { name: string } | null;
};

export default async function CampaignsPageRoute() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const [campaignResult, columnResult] = await Promise.all([
    supabase
      .from("filtration_campaigns")
      .select(
        "id, name, status, total, processed, failed, created_at, group:lead_groups(name)",
      )
      .order("created_at", { ascending: false }),
    supabase
      .from("lead_columns")
      .select("id, name, is_required, position, type")
      .order("position", { ascending: true })
      .order("created_at", { ascending: true }),
  ]);

  let groups: Awaited<ReturnType<typeof listLeadGroups>> = [];
  let groupsError: string | null = null;

  try {
    groups = await listLeadGroups(supabase);
  } catch (caught) {
    groupsError = caught instanceof Error ? caught.message : null;
  }

  const campaigns: CampaignSummary[] = (
    (campaignResult.data ?? []) as unknown as CampaignRow[]
  ).map((row) => ({
    id: row.id,
    name: row.name,
    status: row.status,
    total: row.total,
    processed: row.processed,
    failed: row.failed,
    created_at: row.created_at,
    group_name: row.group?.name ?? null,
  }));

  return (
    <AppShell email={user.email ?? ""}>
      <CampaignsPage
        initialCampaigns={campaigns}
        groups={groups}
        columns={(columnResult.data ?? []) as unknown as LeadColumn[]}
        loadError={campaignResult.error?.message ?? groupsError}
      />
    </AppShell>
  );
}