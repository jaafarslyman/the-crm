"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronLeft,
  Download,
  FolderPlus,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Trash2,
} from "lucide-react";
import Button from "@/components/_ui/button";
import ConfirmDialog from "@/components/leads/confirm-dialog";
import Tag from "@/components/_ui/tag";
import {
  CAMPAIGN_SELECT,
  CAMPAIGN_STATUS_LABEL,
  campaignProgress,
  type Campaign,
  type CampaignItem,
} from "@/lib/campaigns";
import { downloadCsv } from "@/lib/csv";
import {
  addLeadsToGroup,
  createLeadGroup,
  formatGroupDate,
  type LeadGroup,
} from "@/lib/groups";
import type { LeadColumn } from "@/lib/leads";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

const DISPLAY_LIMIT = 1000;
const PAGE = 1000;
/** How many times the page asks n8n for the leads that are still waiting. */
const MAX_ROUNDS = 40;

const STATUS_TONE: Record<Campaign["status"], "green" | "amber" | "neutral" | "red"> =
  {
    running: "green",
    paused: "amber",
    done: "neutral",
    failed: "red",
  };

type CampaignDetailProps = {
  initialCampaign: Campaign;
  initialItems: CampaignItem[];
  columns: LeadColumn[];
  groups: LeadGroup[];
};

export default function CampaignDetail({
  initialCampaign,
  initialItems,
  columns,
  groups,
}: CampaignDetailProps) {
  const router = useRouter();
  const supabase = useMemo(() => getSupabaseBrowserClient(), []);
  const [campaign, setCampaign] = useState(initialCampaign);
  const [items, setItems] = useState(initialItems);
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialCampaign.last_error);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const runningRef = useRef(false);
  const autoStarted = useRef(false);

  const inputColumns = campaign.column_ids.map(
    (id) =>
      columns.find((column) => column.id === id) ?? {
        id,
        name: "Deleted header",
        is_required: false,
        position: 0,
        type: "text" as const,
      },
  );

  const outputColumn =
    columns.find((column) => column.id === campaign.output_column_id) ?? null;
  const outputName = outputColumn?.name ?? "AI result";
  const percent = campaignProgress(campaign);

  const reload = useCallback(async () => {
    const [campaignResult, itemResult] = await Promise.all([
      supabase
        .from("filtration_campaigns")
        .select(CAMPAIGN_SELECT)
        .eq("id", initialCampaign.id)
        .maybeSingle(),
      supabase
        .from("filtration_items")
        .select("id, lead_id, status, input, result, error, model, position")
        .eq("campaign_id", initialCampaign.id)
        .order("position", { ascending: true })
        .limit(DISPLAY_LIMIT),
    ]);

    if (campaignResult.data) setCampaign(campaignResult.data as Campaign);
    if (itemResult.data) setItems(itemResult.data as CampaignItem[]);
    if (campaignResult.error) setError(campaignResult.error.message);
  }, [initialCampaign.id, supabase]);

  const runLoop = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    setError(null);

    try {
      // The whole batch of pending leads is handed to n8n in one request. n8n
      // answers with every lead at once, or one lead at a time on the same open
      // response. The server route writes each answer into its lead as it
      // arrives. A test webhook only accepts one call, so the app asks again
      // only when n8n says the webhook can be called again; otherwise the
      // leads that did not arrive stay waiting and the campaign pauses.
      for (let round = 0; round < MAX_ROUNDS; round += 1) {
        const response = await fetch("/api/campaigns/dispatch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ campaignId: initialCampaign.id }),
        });

        const payload = (await response.json().catch(() => null)) as
          | {
              applied?: number;
              missing?: number;
              done?: boolean;
              retryable?: boolean;
              error?: string;
            }
          | null;

        if (!response.ok) {
          setError(payload?.error ?? "n8n could not finish this campaign.");
          return;
        }

        // Partial answers carry an explanation (e.g. the test webhook closed
        // after the first lead).
        if (payload?.error) setError(payload.error);

        // Every lead has its result now.
        if (payload?.done || !payload?.missing) return;

        // Ask again only when the webhook can take another call and this round
        // moved things forward. Otherwise the waiting leads stay pending.
        if (!payload?.retryable || !payload?.applied) {
          if (!payload?.error) {
            setError(
              `${payload.missing.toLocaleString()} lead(s) are still waiting for results from n8n — press Resume to send them again.`,
            );
          }
          return;
        }

        // Give the workflow a moment before asking for the rest.
        await new Promise((resolve) => setTimeout(resolve, 750));
      }
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "The campaign stopped.",
      );
    } finally {
      runningRef.current = false;
      setRunning(false);
      await reload();
    }
  }, [initialCampaign.id, reload]);

  useEffect(() => {
    if (autoStarted.current) return;
    if (initialCampaign.status !== "running") return;
    autoStarted.current = true;
    // Deferred by a tick so the first update is not a cascading render.
    const timer = setTimeout(() => void runLoop(), 0);
    return () => clearTimeout(timer);
  }, [initialCampaign.status, runLoop]);

  // While a batch is in flight, poll the items so results that land (from n8n
  // or a follow-up) show up without a manual refresh.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void reload(), 2500);
    return () => clearInterval(timer);
  }, [running, reload]);

  async function setStatus(status: Campaign["status"]) {
    setBusy(true);
    try {
      const { error: updateError } = await supabase
        .from("filtration_campaigns")
        .update({ status })
        .eq("id", campaign.id);

      if (updateError) throw new Error(updateError.message);
      setCampaign((current) => ({ ...current, status }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update.");
    } finally {
      setBusy(false);
    }
  }

  async function pause() {
    await setStatus("paused");
  }

  async function resume() {
    setError(null);
    await setStatus("running");
    void runLoop();
  }

  async function retryFailed() {
    setBusy(true);
    setError(null);
    try {
      const { error: resetError } = await supabase
        .from("filtration_items")
        .update({ status: "pending", error: null })
        .eq("campaign_id", campaign.id)
        .eq("status", "failed");

      if (resetError) throw new Error(resetError.message);

      const { error: campaignError } = await supabase
        .from("filtration_campaigns")
        .update({ status: "running", failed: 0, last_error: null })
        .eq("id", campaign.id);

      if (campaignError) throw new Error(campaignError.message);

      setCampaign((current) => ({
        ...current,
        status: "running",
        failed: 0,
        last_error: null,
      }));
      setItems((current) =>
        current.map((item) =>
          item.status === "failed"
            ? { ...item, status: "pending", error: null }
            : item,
        ),
      );
      void runLoop();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not retry.");
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const rows: (string | number)[][] = [
        [...inputColumns.map((column) => column.name), outputName],
      ];

      for (let from = 0; ; from += PAGE) {
        const { data, error: pageError } = await supabase
          .from("filtration_items")
          .select("input, result, position")
          .eq("campaign_id", campaign.id)
          .order("position", { ascending: true })
          .range(from, from + PAGE - 1);

        if (pageError) throw new Error(pageError.message);

        const batch = (data ?? []) as {
          input: Record<string, string> | null;
          result: string | null;
        }[];

        batch.forEach((item) => {
          rows.push([
            ...inputColumns.map((column) => item.input?.[column.id] ?? ""),
            item.result ?? "",
          ]);
        });

        if (batch.length < PAGE) break;
      }

      const stamp = new Date().toISOString().slice(0, 10);
      downloadCsv(
        `${campaign.name.replace(/[^\w-]+/g, "-").toLowerCase()}-${stamp}.csv`,
        rows,
      );
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not download the CSV.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function saveAsGroup() {
    setBusy(true);
    setError(null);
    try {
      const group =
        groups.find((item) => item.id === campaign.saved_group_id) ??
        (await createLeadGroup(supabase, campaign.name));

      const leadIds: string[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error: pageError } = await supabase
          .from("filtration_items")
          .select("lead_id")
          .eq("campaign_id", campaign.id)
          .eq("status", "done")
          .order("position", { ascending: true })
          .range(from, from + PAGE - 1);

        if (pageError) throw new Error(pageError.message);

        const batch = (data ?? []) as { lead_id: string | null }[];
        batch.forEach((item) => {
          if (item.lead_id) leadIds.push(item.lead_id);
        });
        if (batch.length < PAGE) break;
      }

      if (!leadIds.length) throw new Error("There are no finished leads to save.");

      await addLeadsToGroup(supabase, group.id, leadIds);

      const { error: linkError } = await supabase
        .from("filtration_campaigns")
        .update({ saved_group_id: group.id })
        .eq("id", campaign.id);

      if (linkError) throw new Error(linkError.message);

      setCampaign((current) => ({ ...current, saved_group_id: group.id }));
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not save the group.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      const { error: deleteError } = await supabase
        .from("filtration_campaigns")
        .delete()
        .eq("id", campaign.id);

      if (deleteError) throw new Error(deleteError.message);
      router.push("/campaigns");
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not delete the campaign.",
      );
      setBusy(false);
      setConfirmDelete(false);
    }
  }

  const finished = campaign.processed + campaign.failed;
  const savedGroup = groups.find((group) => group.id === campaign.saved_group_id);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-5 sm:px-6">
        <div className="flex min-w-0 items-center gap-1.5">
          <Link
            href="/campaigns"
            aria-label="Back to campaigns"
            className="flex size-7 items-center justify-center rounded-lg text-subtle transition-colors duration-150 hover:bg-black/5 hover:text-foreground"
          >
            <ChevronLeft className="size-4" />
          </Link>
          <h1 className="truncate text-[15px] leading-none font-semibold tracking-[-0.01em]">
            {campaign.name}
          </h1>
          <Tag tone={STATUS_TONE[campaign.status]} size="sm" className="ml-1">
            {CAMPAIGN_STATUS_LABEL[campaign.status]}
          </Tag>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {campaign.status === "running" ? (
            <Button
              variant="secondary"
              size="md"
              onClick={() => void pause()}
              disabled={busy}
            >
              <Pause className="size-3.5" />
              Pause
            </Button>
          ) : (
            <Button
              variant="primary"
              size="md"
              onClick={() => void resume()}
              disabled={busy || campaign.status === "done"}
            >
              <Play className="size-3.5" />
              Resume
            </Button>
          )}
          {campaign.failed > 0 && (
            <Button
              variant="secondary"
              size="md"
              onClick={() => void retryFailed()}
              disabled={busy || running}
              title="Send the failed leads to n8n again"
            >
              <RotateCcw className="size-3.5" />
              Retry failed
            </Button>
          )}
        </div>
      </header>

      <div className="flex shrink-0 flex-col gap-3 px-5 py-3.5 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[12px] text-subtle tabular-nums">
            <span>
              {finished.toLocaleString()} of {campaign.total.toLocaleString()}{" "}
              processed
            </span>
            {campaign.failed > 0 && (
              <span className="text-danger">
                {campaign.failed.toLocaleString()} failed
              </span>
            )}
            <span aria-hidden>·</span>
            <span>Results go into “{outputName}”</span>
            <span aria-hidden>·</span>
            <span>{formatGroupDate(campaign.created_at)}</span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="secondary"
              size="md"
              onClick={() => void download()}
              disabled={busy || campaign.processed === 0}
            >
              <Download className="size-3.5" />
              Download CSV
            </Button>
            <Button
              variant="secondary"
              size="md"
              onClick={() => void saveAsGroup()}
              disabled={busy || campaign.processed === 0}
              title="Add the finished leads to a lead group"
            >
              {busy ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <FolderPlus className="size-3.5" />
              )}
              {savedGroup ? "Save again" : "Save as lead group"}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setConfirmDelete(true)}
              disabled={busy}
              aria-label="Delete campaign"
              title="Delete campaign"
              className="text-faint hover:text-danger"
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-track">
            <span
              className={
                campaign.status === "failed"
                  ? "h-full rounded-full bg-[#d92d20]"
                  : "h-full rounded-full bg-primary"
              }
              style={{ width: `${percent}%` }}
            />
          </span>
          <span className="w-[42px] text-right text-[11.5px] text-subtle tabular-nums">
            {percent}%
          </span>
        </div>

        {running && (
          <p className="flex items-center gap-2 text-[12px] leading-none text-soft">
            <Loader2 className="size-3.5 animate-spin" />
            Sending the pending leads to n8n…
          </p>
        )}

        {savedGroup && (
          <p className="text-[12px] leading-none text-soft">
            Saved to the lead group{" "}
            <Link
              href={`/leads/groups/${savedGroup.id}`}
              className="underline decoration-from-font underline-offset-2 hover:text-foreground"
            >
              {savedGroup.name}
            </Link>
            .
          </p>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3 py-2.5">
            <p className="flex-1 text-[12px] leading-[1.45] text-[#b42318]">
              {error}
            </p>
          </div>
        )}
      </div>

      <main className="min-h-0 flex-1 overflow-auto border-t border-border">
        {items.length === 0 ? (
          <div className="flex h-full items-center justify-center pb-16">
            <Loader2 className="size-5 animate-spin text-faint" />
          </div>
        ) : (
          <table className="w-full border-collapse text-left">
            <thead className="sticky top-0 z-10 bg-white">
              <tr className="border-b border-border">
                <th className="w-10 px-3 py-2.5 text-[11px] font-medium text-subtle">
                  #
                </th>
                {inputColumns.map((column) => (
                  <th
                    key={column.id}
                    className="px-3 py-2.5 text-[11px] font-medium whitespace-nowrap text-subtle"
                  >
                    {column.name}
                  </th>
                ))}
                <th className="px-3 py-2.5 text-[11px] font-medium text-subtle">
                  {outputName}
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr
                  key={item.id}
                  className="border-b border-border align-top last:border-0"
                >
                  <td className="px-3 py-2 text-[11.5px] text-faint tabular-nums">
                    {item.position + 1}
                  </td>
                  {inputColumns.map((column) => (
                    <td
                      key={column.id}
                      className="max-w-[240px] truncate px-3 py-2 text-[12px] text-soft"
                      title={item.input?.[column.id] ?? ""}
                    >
                      {item.input?.[column.id]?.trim() || "—"}
                    </td>
                  ))}
                  <td className="max-w-[360px] px-3 py-2 text-[12px] text-foreground">
                    {item.status === "done" ? (
                      <span className="whitespace-pre-wrap">{item.result}</span>
                    ) : item.status === "failed" ? (
                      <span className="text-danger" title={item.error ?? ""}>
                        {item.error ?? "Failed"}
                      </span>
                    ) : (
                      <span className="text-faint">Waiting…</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </main>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this campaign?"
        description={`“${campaign.name}” and its results will be removed. The leads and the answers already written into them stay.`}
        onConfirm={remove}
      />
    </div>
  );
}