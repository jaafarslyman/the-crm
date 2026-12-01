import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  N8N_WEBHOOK_URL,
  extractResult,
  normalizeRows,
  readResponseDocuments,
  rowLeadId,
} from "@/lib/n8n";

export const dynamic = "force-dynamic";

/** Whole batches are worth waiting for; slower than this is a stalled workflow. */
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

  const items: Item[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("filtration_items")
      .select("id, lead_id, input, position")
      .eq("campaign_id", campaignId)
      .eq("status", "pending")
      .order("position", { ascending: true })
      .range(from, from + PAGE - 1);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const batch = (data ?? []) as Item[];
    items.push(...batch);
    if (batch.length < PAGE) break;
  }

  if (!items.length) {
    const done = campaign.processed + campaign.failed >= campaign.total;
    if (campaign.status !== "paused") {
      await supabase
        .from("filtration_campaigns")
        .update({
          status: done
            ? campaign.failed > 0
              ? "failed"
              : "done"
            : "running",
        })
        .eq("id", campaignId);
    }

    return NextResponse.json({
      ok: true,
      sent: 0,
      applied: 0,
      missing: 0,
      done: true,
    });
  }

  // Captured for the row handler below: TypeScript does not keep the null
  // narrowing of `campaign` inside a nested function.
  const active = campaign;

  const outputName =
    columnNames.get(active.output_column_id ?? "") ?? "Result";

  const instruction =
    active.output_instruction?.trim() ||
    `write your result in the column named '${outputName}'`;

  // Every lead becomes one object: its sent values under their headers, plus the
  // lead id so the answer can be matched back to the lead it describes.
  const labels = new Set<string>(["prompt", "output"]);
  const byLeadId = new Map<string, Item>();

  const leads = items.map((item) => {
    const row: Record<string, string> = {};

    for (const [columnId, value] of Object.entries(item.input ?? {})) {
      const name = columnNames.get(columnId) ?? "Column";
      row[name] = value ?? "";
      labels.add(name);
    }

    // Send the lead's database id as the handle; fall back to the queue row id
    // when a lead row has none, so n8n can still echo an identifier back.
    const handle = item.lead_id ?? item.id;
    row.lead_id = handle;
    byLeadId.set(handle, item);
    if (item.lead_id) byLeadId.set(item.lead_id, item);
    byLeadId.set(item.id, item);

    return row;
  });

  // Per-item input values keyed by column name, used to match results when n8n
  // drops or renames the lead handle.
  const itemInputByName = items.map((item) => {
    const byName: Record<string, string> = {};
    for (const [columnId, value] of Object.entries(item.input ?? {})) {
      const name = columnNames.get(columnId) ?? "Column";
      byName[name] = value ?? "";
    }
    return byName;
  });

  let response: Response;
  try {
    response = await fetch(N8N_WEBHOOK_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      // Leads go out as an array (one object per lead) so n8n can split it
      // inside the workflow; the prompt and the output instruction travel as
      // their own items next to it.
      body: JSON.stringify([
        { leads },
        { prompt: active.prompt },
        { output: instruction },
      ]),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (caught) {
    const message =
      caught instanceof Error ? caught.message : "The request failed.";

    await supabase
      .from("filtration_items")
      .update({
        status: "failed",
        error: `n8n could not be reached: ${message}`.slice(0, 800),
      })
      .in(
        "id",
        items.map((item) => item.id),
      );

    if (campaign.status !== "paused") {
      await supabase
        .from("filtration_campaigns")
        .update({
          status: "failed",
          failed: campaign.failed + items.length,
          last_error: `n8n could not be reached: ${message}`.slice(0, 800),
        })
        .eq("id", campaignId);
    }

    return NextResponse.json(
      {
        error: `n8n could not be reached: ${message}`,
        applied: 0,
        missing: items.length,
        done: false,
      },
      { status: 502 },
    );
  }

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 400).trim();
    const message = `n8n answered ${response.status}${
      detail ? `: ${detail}` : "."
    }`;

    await supabase
      .from("filtration_items")
      .update({ status: "failed", error: message.slice(0, 800) })
      .in(
        "id",
        items.map((item) => item.id),
      );

    if (campaign.status !== "paused") {
      await supabase
        .from("filtration_campaigns")
        .update({
          status: "failed",
          failed: campaign.failed + items.length,
          last_error: message.slice(0, 800),
        })
        .eq("id", campaignId);
    }

    return NextResponse.json(
      { error: message, applied: 0, missing: items.length, done: false },
      { status: 502 },
    );
  }

  const handled = new Set<string>();
  let applied = 0;

  /**
   * Place one returned lead's answer next to that lead. Matching order:
   * 1. the lead handle (lead id / queue id) n8n echoed back,
   * 2. the input values the app sent (when the handle is missing/renamed),
   * 3. the response order, once the identified leads are used up.
   */
  async function applyRow(row: Record<string, unknown>) {
    const leadId = rowLeadId(row);
    let item: Item | undefined;

    // 1. Direct handle match (lead id or queue id).
    if (leadId) {
      item = byLeadId.get(leadId);
      if (!item) {
        item = items.find(
          (candidate) => candidate.id === leadId && !handled.has(candidate.id),
        );
      }
      if (item && handled.has(item.id)) item = undefined;
    }

    // 2. Match by echoed input values when the handle is missing/renamed.
    if (!item) {
      let bestScore = 0;
      let bestItem: Item | undefined;
      let tie = false;
      for (let i = 0; i < items.length; i++) {
        const candidate = items[i];
        if (handled.has(candidate.id)) continue;
        const byName = itemInputByName[i];
        let score = 0;
        for (const [name, value] of Object.entries(byName)) {
          const trimmed = (value ?? "").trim();
          if (!trimmed) continue;
          const rowValue = row[name];
          if (rowValue != null && String(rowValue).trim() === trimmed) {
            score += 1;
          }
        }
        if (score > bestScore) {
          bestScore = score;
          bestItem = candidate;
          tie = false;
        } else if (score === bestScore && score > 0) {
          tie = true;
        }
      }
      if (bestItem && bestScore > 0 && !tie) {
        item = bestItem;
      }
    }

    // 3. Positional fallback for ordered responses without any identifier.
    if (!item) {
      item = items.find((candidate) => !handled.has(candidate.id));
    }

    if (!item || handled.has(item.id)) return;

    const result = extractResult(row, outputName, labels);
    if (!result) return;

    if (item.lead_id && active.output_column_id) {
      const { data: lead } = await supabase
        .from("leads")
        .select("id, values")
        .eq("id", item.lead_id)
        .maybeSingle();

      if (lead) {
        const values = {
          ...((lead.values as Record<string, string> | null) ?? {}),
          [active.output_column_id]: result,
        };

        const { error: writeError } = await supabase
          .from("leads")
          .update({ values })
          .eq("id", lead.id);

        if (writeError) return;
      }
    }

    const { error: itemError } = await supabase
      .from("filtration_items")
      .update({ status: "done", result, model: "n8n", error: null })
      .eq("id", item.id);

    if (itemError) return;

    handled.add(item.id);
    applied += 1;
  }

  let documents = 0;
  let sawContent = false;

  try {
    await readResponseDocuments(response, async (document) => {
      sawContent = true;
      // A document can hold one lead or the whole batch; normalize expands it.
      const rows = normalizeRows(document);
      documents += 1;
      if (!rows.length) return;
      for (const row of rows) {
        await applyRow(row);
      }
    });
  } catch (caught) {
    // The stream ended early (timeout/abort). Results that already arrived are
    // applied; the rest stay pending for the next request.
    console.log(
      "[dispatch] response stream ended early:",
      caught instanceof Error ? caught.message : String(caught),
      "applied:",
      applied,
    );
  }

  if (!sawContent || (documents === 0 && applied === 0)) {
    const message =
      "n8n did not answer with results yet. The leads stay waiting — press Resume to send them again.";

    await supabase
      .from("filtration_items")
      .update({ status: "pending", error: message })
      .in(
        "id",
        items.filter((item) => !handled.has(item.id)).map((item) => item.id),
      );

    if (campaign.status !== "paused") {
      await supabase
        .from("filtration_campaigns")
        .update({
          status: "running",
          processed: campaign.processed + applied,
          last_error: message,
        })
        .eq("id", campaignId);
    }

    return NextResponse.json(
      { ok: false, applied, missing: items.length - applied, done: false },
      { status: 502 },
    );
  }

  // Leads n8n did not answer for in this response are left pending (still
  // "waiting"): the workflow may still be working through them, and a
  // follow-up request retries only the ones that are still pending.
  const missing = items.filter((item) => !handled.has(item.id));

  const processed = campaign.processed + applied;
  // Rows that arrived but had no usable answer are not failures; they remain
  // waiting just like the leads n8n has not sent yet.
  const failed = campaign.failed;
  const finished = processed + failed >= campaign.total && missing.length === 0;

  const status = !finished
    ? "running"
    : failed > 0
      ? "failed"
      : "done";

  if (campaign.status !== "paused") {
    await supabase
      .from("filtration_campaigns")
      .update({
        processed,
        failed,
        status,
        last_error: missing.length
          ? `${missing.length.toLocaleString()} lead(s) are still waiting for results from n8n.`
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
    sent: items.length,
    applied,
    missing: missing.length,
    done: finished,
  });
}
