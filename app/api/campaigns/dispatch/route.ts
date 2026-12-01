import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  N8N_WEBHOOK_URL,
  extractResult,
  normalizeRows,
  rowLeadId,
} from "@/lib/n8n";

export const dynamic = "force-dynamic";

const TIMEOUT_MS = 120_000;
const PAGE = 500;

type Campaign = {
  id: string;
  name: string;
  status: string;
  prompt: string;
  total: number;
  processed: number;
  failed: number;
  output_column_id: string | null;
  output_instruction: string | null;
};

type Item = {
  id: string;
  lead_id: string | null;
  input: Record<string, string> | null;
  position: number;
};

type Column = { id: string; name: string };

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  }

  let body: { campaignId?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const campaignId = body.campaignId;
  if (!campaignId) {
    return NextResponse.json(
      { error: "A campaign is required." },
      { status: 400 },
    );
  }

  const [{ data: campaignRow, error: campaignError }, { data: columnRows }] =
    await Promise.all([
      supabase
        .from("filtration_campaigns")
        .select("*")
        .eq("id", campaignId)
        .maybeSingle(),
      supabase.from("lead_columns").select("id, name"),
    ]);

  if (campaignError) {
    return NextResponse.json({ error: campaignError.message }, { status: 500 });
  }

  const campaign = campaignRow as Campaign | null;
  if (!campaign) {
    return NextResponse.json(
      { error: "That campaign no longer exists." },
      { status: 404 },
    );
  }

  if (campaign.status === "paused") {
    return NextResponse.json(
      { error: "This campaign is paused." },
      { status: 409 },
    );
  }

  const columns = (columnRows ?? []) as Column[];
  const columnNames = new Map(columns.map((column) => [column.id, column.name]));

  const { data: pendingRows, error: pendingError } = await supabase
    .from("filtration_items")
    .select("id, lead_id, input, position")
    .eq("campaign_id", campaignId)
    .eq("status", "pending")
    .order("position", { ascending: true })
    .limit(1);

  if (pendingError) {
    return NextResponse.json({ error: pendingError.message }, { status: 500 });
  }

  const item = (pendingRows?.[0] ?? null) as Item | null;

  if (!item) {
    if (campaign.status !== "paused") {
      const done = campaign.processed + campaign.failed >= campaign.total;
      await supabase
        .from("filtration_campaigns")
        .update({ status: done ? (campaign.failed > 0 ? "failed" : "done") : "running" })
        .eq("id", campaignId);
    }

    return NextResponse.json({ ok: true, sent: 0, applied: 0, missing: 0, done: true });
  }

  const outputName =
    columnNames.get(campaign.output_column_id ?? "") ?? "Result";

  const instruction =
    campaign.output_instruction?.trim() ||
    `write your result in the column named '${outputName}'`;

  const labels = new Set<string>(["prompt", "output"]);
  const byLeadId = new Map<string, Item>();
  if (item.lead_id) byLeadId.set(item.lead_id, item);

  const leadRow: Record<string, string> = {};
  for (const [columnId, value] of Object.entries(item.input ?? {})) {
    const name = columnNames.get(columnId) ?? "Column";
    leadRow[name] = value ?? "";
    labels.add(name);
  }
  leadRow.lead_id = item.lead_id ?? item.id;

  const leads = [leadRow];

  let response: Response;
  try {
    response = await fetch(N8N_WEBHOOK_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify([
        { leads },
        { prompt: campaign.prompt },
        { output: instruction },
      ]),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (caught) {
    const message =
      caught instanceof Error ? caught.message : "The request failed.";

    await supabase
      .from("filtration_items")
      .update({ status: "failed", error: `n8n could not be reached: ${message}`.slice(0, 800) })
      .eq("id", item.id);

    if (campaign.status !== "paused") {
      await supabase
        .from("filtration_campaigns")
        .update({
          status: "failed",
          failed: campaign.failed + 1,
          last_error: `n8n could not be reached: ${message}`.slice(0, 800),
        })
        .eq("id", campaignId);
    }

    return NextResponse.json(
      { error: `n8n could not be reached: ${message}`, applied: 0, missing: 1, done: false },
      { status: 502 },
    );
  }

  const text = await response.text();

  if (!response.ok) {
    const detail = text.slice(0, 400).trim();
    const message = `n8n answered ${response.status}${detail ? `: ${detail}` : "."}`;

    await supabase
      .from("filtration_items")
      .update({ status: "failed", error: message.slice(0, 800) })
      .eq("id", item.id);

    if (campaign.status !== "paused") {
      await supabase
        .from("filtration_campaigns")
        .update({
          status: "failed",
          failed: campaign.failed + 1,
          last_error: message.slice(0, 800),
        })
        .eq("id", campaignId);
    }

    return NextResponse.json(
      { error: message, applied: 0, missing: 1, done: false },
      { status: 502 },
    );
  }

  let payload: unknown = null;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = null;
  }

  if (!payload) {
    const message =
      "n8n did not answer with JSON. Set the webhook to respond with the result items.";

    await supabase
      .from("filtration_items")
      .update({ status: "failed", error: message })
      .eq("id", item.id);

    if (campaign.status !== "paused") {
      await supabase
        .from("filtration_campaigns")
        .update({
          status: "failed",
          failed: campaign.failed + 1,
          last_error: message,
        })
        .eq("id", campaignId);
    }

    return NextResponse.json(
      { error: message, applied: 0, missing: 1, done: false },
      { status: 502 },
    );
  }

  const rows = normalizeRows(payload);

  let matchedRow: (typeof rows)[number] | undefined;
  for (const row of rows) {
    const leadId = rowLeadId(row);
    if (leadId && byLeadId.has(leadId)) {
      matchedRow = row;
      break;
    }
  }
  if (!matchedRow && rows.length) matchedRow = rows[0];

  let applied = 0;
  let missing = 0;

  if (matchedRow) {
    const result = extractResult(matchedRow, outputName, labels);
    if (result) {
      if (item.lead_id && campaign.output_column_id) {
        const { data: lead } = await supabase
          .from("leads")
          .select("id, values")
          .eq("id", item.lead_id)
          .maybeSingle();

        if (lead) {
          const values = {
            ...((lead.values as Record<string, string> | null) ?? {}),
            [campaign.output_column_id]: result,
          };

          await supabase
            .from("leads")
            .update({ values })
            .eq("id", lead.id);
        }
      }

      const { error: itemError } = await supabase
        .from("filtration_items")
        .update({ status: "done", result, model: "n8n", error: null })
        .eq("id", item.id);

      if (!itemError) {
        applied = 1;
      } else {
        missing = 1;
      }
    } else {
      missing = 1;
    }
  } else {
    missing = 1;
  }

  if (missing) {
    await supabase
      .from("filtration_items")
      .update({ status: "failed", error: "n8n returned no result for this lead." })
      .eq("id", item.id);
  }

  const { count: remaining } = await supabase
    .from("filtration_items")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .eq("status", "pending");

  const morePending = (remaining ?? 0) > 0;

  const processed = campaign.processed + applied;
  const failed = campaign.failed + missing;

  if (campaign.status !== "paused") {
    const status = morePending ? "running" : failed > 0 ? "failed" : "done";
    await supabase
      .from("filtration_campaigns")
      .update({
        processed,
        failed,
        status,
        last_error: missing
          ? "n8n returned no result for this lead."
          : null,
      })
      .eq("id", campaignId);
  } else {
    await supabase
      .from("filtration_campaigns")
      .update({ processed, failed })
      .eq("id", campaignId);
  }

  return NextResponse.json({
    ok: true,
    sent: 1,
    applied,
    missing,
    done: !morePending,
  });
}