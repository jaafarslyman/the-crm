import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import AppShell from "@/components/nav/app-shell";
import CampaignDetail from "@/components/campaigns/campaign-detail";
import {
  CAMPAIGN_SELECT,
  type Campaign,
  type CampaignItem,
} from "@/lib/campaigns";
import { listLeadGroups, type LeadGroup } from "@/lib/groups";
import type { LeadColumn } from "@/lib/leads";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Campaign",
};

const DISPLAY_LIMIT = 1000;

export default async function CampaignPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const [campaignResult, itemResult, columnResult] = await Promise.all([
    supabase.from("filtration_campaigns").select(CAMPAIGN_SELECT).eq("id", id).maybeSingle(),
    supabase
      .from("filtration_items")
      .select("id, lead_id, status, input, result, error, model, position")
      .eq("campaign_id", id)
      .order("position", { ascending: true })
      .limit(DISPLAY_LIMIT),
    supabase
      .from("lead_columns")
      .select("id, name, is_required, position, type")
      .order("position", { ascending: true })
      .order("created_at", { ascending: true }),
  ]);

  if (!campaignResult.data) notFound();

  let groups: LeadGroup[] = [];
  try {
    groups = await listLeadGroups(supabase);
  } catch {
    groups = [];
  }

  return (
    <AppShell email={user.email ?? ""}>
      <CampaignDetail
        initialCampaign={campaignResult.data as unknown as Campaign}
        initialItems={(itemResult.data ?? []) as unknown as CampaignItem[]}
        columns={(columnResult.data ?? []) as unknown as LeadColumn[]}
        groups={groups}
      />
    </AppShell>
  );
}