"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Plus, Settings2, Sparkles } from "lucide-react";
import Button from "@/components/_ui/button";
import Tag from "@/components/_ui/tag";
import AiConfigDialog from "@/components/campaigns/ai-config-dialog";
import CreateCampaignDialog from "@/components/campaigns/create-campaign-dialog";
import {
  CAMPAIGN_STATUS_LABEL,
  campaignProgress,
  type CampaignStatus,
} from "@/lib/campaigns";
import { formatGroupDate, type LeadGroup } from "@/lib/groups";
import type { LeadColumn } from "@/lib/leads";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

export type CampaignSummary = {
  id: string;
  name: string;
  status: CampaignStatus;
  total: number;
  processed: number;
  failed: number;
  created_at: string;
  group_name: string | null;
};

const STATUS_TONE: Record<CampaignStatus, "green" | "amber" | "neutral" | "red"> =
  {
    running: "green",
    paused: "amber",
    done: "neutral",
    failed: "red",
  };

type CampaignsPageProps = {
  initialCampaigns: CampaignSummary[];
  groups: LeadGroup[];
  columns: LeadColumn[];
  loadError: string | null;
};

export default function CampaignsPage({
  initialCampaigns,
  groups,
  columns,
  loadError,
}: CampaignsPageProps) {
  const router = useRouter();
  const supabase = useMemo(() => getSupabaseBrowserClient(), []);
  const campaigns = initialCampaigns;
  const [configOpen, setConfigOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const error = loadError;

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      supabase.from("ai_settings").select("api_key").maybeSingle(),
      supabase.from("ai_models").select("id").limit(1),
    ]).then(([settings, models]) => {
      if (cancelled) return;
      setConfigured(
        Boolean(settings.data?.api_key?.trim()) && (models.data?.length ?? 0) > 0,
      );
    });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-5 sm:px-6">
        <h1 className="truncate text-[15px] leading-none font-semibold tracking-[-0.01em]">
          Filtration campaigns
        </h1>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setConfigOpen(true)}
            aria-label="AI settings"
            title="AI settings"
            className="text-soft hover:text-foreground"
          >
            <Settings2 className="size-4" />
          </Button>
          <Button
            variant="secondary"
            size="md"
            onClick={() => setCreateOpen(true)}
          >
            <Plus className="size-3.5" />
            New campaign
          </Button>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-auto">
        {error && (
          <div className="mx-5 mt-4 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3 py-2.5 sm:mx-6">
            <p className="text-[12px] leading-[1.45] text-[#b42318]">{error}</p>
          </div>
        )}

        {configured === false && (
          <div className="mx-5 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#fde9c8] bg-[#fffbeb] px-3 py-2.5 sm:mx-6">
            <p className="text-[12px] leading-[1.45] text-[#a16207]">
              Add your OpenRouter key and a model before running a campaign.
            </p>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setConfigOpen(true)}
            >
              <Settings2 className="size-3.5" />
              Configure AI
            </Button>
          </div>
        )}

        {campaigns.length === 0 ? (
          <div className="flex h-full items-center justify-center px-6 pb-16">
            <div className="flex max-w-[380px] flex-col items-center text-center">
              <span className="mb-4 flex size-11 items-center justify-center rounded-2xl bg-[#f5f5f7] text-soft">
                <Sparkles className="size-5" />
              </span>
              <h2 className="text-[15px] leading-none font-semibold">
                Filter your leads with AI
              </h2>
              <p className="mt-2 text-[12.5px] leading-[1.5] text-soft">
                A campaign takes a group of leads, sends each one to the model
                with the headers you pick, and writes the answer into a column.
                You get a result list you can keep as a lead group.
              </p>
              <Button
                variant="primary"
                size="md"
                className="mt-5"
                onClick={() => setCreateOpen(true)}
              >
                <Plus className="size-4" />
                New campaign
              </Button>
            </div>
          </div>
        ) : (
          <ul className="flex flex-col gap-2 p-5 sm:p-6">
            {campaigns.map((campaign) => {
              const percent = campaignProgress(campaign);
              return (
                <li key={campaign.id}>
                  <Link
                    href={`/campaigns/${campaign.id}`}
                    className="flex items-center gap-4 rounded-2xl border border-border bg-white px-4 py-3.5 shadow-[0px_1px_2px_rgba(0,0,0,0.04)] transition-shadow duration-200 ease-power3-out hover:shadow-soft"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-[13.5px] leading-none font-medium text-foreground">
                          {campaign.name}
                        </span>
                        <Tag tone={STATUS_TONE[campaign.status]} size="sm">
                          {CAMPAIGN_STATUS_LABEL[campaign.status]}
                        </Tag>
                      </span>
                      <span className="mt-2 block truncate text-[11.5px] leading-none text-subtle">
                        {campaign.group_name ?? "All leads"}
                        <span aria-hidden> · </span>
                        {campaign.processed.toLocaleString()} of{" "}
                        {campaign.total.toLocaleString()} done
                        {campaign.failed > 0 && (
                          <>
                            <span aria-hidden> · </span>
                            {campaign.failed.toLocaleString()} failed
                          </>
                        )}
                        <span aria-hidden> · </span>
                        {formatGroupDate(campaign.created_at)}
                      </span>
                      <span className="mt-2.5 flex h-1 overflow-hidden rounded-full bg-track">
                        <span
                          className="h-full rounded-full bg-primary"
                          style={{ width: `${percent}%` }}
                        />
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-faint" />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </main>

      <AiConfigDialog open={configOpen} onOpenChange={setConfigOpen} />

      <CreateCampaignDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        groups={groups}
        columns={columns}
        onCreated={(id) => {
          setCreateOpen(false);
          router.push(`/campaigns/${id}`);
        }}
      />
    </div>
  );
}