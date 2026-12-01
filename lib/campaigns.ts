import type { SupabaseClient } from "@supabase/supabase-js";

export type CampaignStatus = "running" | "paused" | "done" | "failed";

export type Campaign = {
  id: string;
  name: string;
  status: CampaignStatus;
  total: number;
  processed: number;
  failed: number;
  prompt: string;
  column_ids: string[];
  output_column_id: string | null;
  /** The exact line sent to n8n telling it where the answers belong. */
  output_instruction: string | null;
  group_id: string | null;
  saved_group_id: string | null;
  last_error: string | null;
  created_at: string;
};

export type CampaignItemStatus = "pending" | "done" | "failed";

export type CampaignItem = {
  id: string;
  lead_id: string | null;
  status: CampaignItemStatus;
  input: Record<string, string>;
  result: string | null;
  error: string | null;
  model: string | null;
  position: number;
};

/** Everything on the campaign row; tolerant of the optional instruction column. */
export const CAMPAIGN_SELECT = "*";

const READ_PAGE = 1000;
const ITEM_CHUNK = 200;

type LeadRow = { id: string; values: Record<string, string> | null };

/** Every lead of a group (or of the whole table), values included. */
export async function fetchScopedLeads(
  supabase: SupabaseClient,
  groupId: string | null,
) {
  const rows: LeadRow[] = [];

  for (let from = 0; ; from += READ_PAGE) {
    const result = groupId
      ? await supabase
          .from("leads")
          .select("id, values, lead_group_members!inner(group_id)")
          .eq("lead_group_members.group_id", groupId)
          .order("position", { ascending: true })
          .order("created_at", { ascending: true })
          .range(from, from + READ_PAGE - 1)
      : await supabase
          .from("leads")
          .select("id, values")
          .order("position", { ascending: true })
          .order("created_at", { ascending: true })
          .range(from, from + READ_PAGE - 1);

    if (result.error) throw new Error(result.error.message);

    const batch = (result.data ?? []) as unknown as LeadRow[];
    rows.push(...batch);
    if (batch.length < READ_PAGE) break;
  }

  return rows;
}

type CreateCampaignInput = {
  name: string;
  groupId: string | null;
  prompt: string;
  columnIds: string[];
  /** Send the answer here, or create this header first. */
  outputColumnId: string | null;
  newOutputColumnName: string | null;
  /** Allowed to replace values that are already in the chosen header. */
  overwriteExisting: boolean;
  onProgress?: (done: number, total: number) => void;
};

/**
 * The line n8n receives about its output, in the three shapes the flow allows:
 * a brand new header, an existing header that is overwritten, or an empty one.
 */
export function buildOutputInstruction(input: {
  name: string;
  isNew: boolean;
  overwrite: boolean;
}) {
  const quoted = `'${input.name}'`;
  if (input.isNew) {
    return `write your result for each lead in a new column named ${quoted}`;
  }
  if (input.overwrite) {
    return `write your result for each lead under the column named ${quoted}, this column already has value in it so overwrite them with your results`;
  }
  return `write your result in the column named ${quoted}`;
}

/**
 * Creates a campaign: one queue row per lead in the chosen scope, with the
 * labelled values that will be sent for it.
 */
export async function createCampaign(
  supabase: SupabaseClient,
  input: CreateCampaignInput,
) {
  const leads = await fetchScopedLeads(supabase, input.groupId);

  if (!leads.length) {
    throw new Error(
      input.groupId
        ? "That group has no leads yet."
        : "Your leads table is empty.",
    );
  }

  let outputColumnId = input.outputColumnId;
  let outputColumnName = "";
  let isNewColumn = false;

  if (!outputColumnId) {
    const name = (input.newOutputColumnName ?? "").trim();
    if (!name) throw new Error("Name the column the answers go into.");

    const { data: last } = await supabase
      .from("lead_columns")
      .select("position")
      .order("position", { ascending: false })
      .limit(1)
      .maybeSingle();

    const { data: column, error: columnError } = await supabase
      .from("lead_columns")
      .insert({
        name,
        is_required: false,
        type: "text",
        position: (last?.position ?? -1) + 1,
      })
      .select("id")
      .single();

    if (columnError) throw new Error(columnError.message);
    outputColumnId = (column as { id: string }).id;
    outputColumnName = name;
    isNewColumn = true;
  } else {
    const { data: column } = await supabase
      .from("lead_columns")
      .select("name")
      .eq("id", outputColumnId)
      .maybeSingle();

    outputColumnName = (column as { name: string } | null)?.name ?? "Result";
  }

  const alreadyFilled = leads.some(
    (lead) => (lead.values?.[outputColumnId] ?? "").trim() !== "",
  );

  if (!isNewColumn && alreadyFilled && !input.overwriteExisting) {
    throw new Error(
      `“${outputColumnName}” already has values. Choose a new, empty header instead.`,
    );
  }

  const outputInstruction = buildOutputInstruction({
    name: outputColumnName,
    isNew: isNewColumn,
    overwrite: !isNewColumn && alreadyFilled && input.overwriteExisting,
  });

  const campaign = {
    name: input.name.trim(),
    group_id: input.groupId,
    prompt: input.prompt.trim(),
    column_ids: input.columnIds,
    output_column_id: outputColumnId,
    status: "running",
    total: leads.length,
  };

  let created = await supabase
    .from("filtration_campaigns")
    .insert({ ...campaign, output_instruction: outputInstruction })
    .select("id")
    .single();

  // The instruction column arrives with supabase/n8n-campaigns.sql; until that
  // is applied the campaign is still created and the line is built at dispatch.
  if (created.error && /output_instruction/i.test(created.error.message)) {
    created = await supabase
      .from("filtration_campaigns")
      .insert(campaign)
      .select("id")
      .single();
  }

  const { data: campaignRow, error: campaignError } = created;

  if (campaignError) throw new Error(campaignError.message);
  const campaignId = (campaignRow as { id: string }).id;

  let sent = 0;

  for (let start = 0; start < leads.length; start += ITEM_CHUNK) {
    const rows = leads.slice(start, start + ITEM_CHUNK).map((lead, index) => {
      const values = lead.values ?? {};
      const payload: Record<string, string> = {};
      for (const columnId of input.columnIds) {
        payload[columnId] = values[columnId] ?? "";
      }

      return {
        campaign_id: campaignId,
        lead_id: lead.id,
        input: payload,
        position: start + index,
      };
    });

    const { error } = await supabase.from("filtration_items").insert(rows);
    if (error) {
      // Do not leave a half-built campaign behind.
      await supabase.from("filtration_campaigns").delete().eq("id", campaignId);
      throw new Error(error.message);
    }

    sent += rows.length;
    input.onProgress?.(sent, leads.length);
  }

  return campaignId;
}

export function campaignProgress(
  campaign: Pick<Campaign, "total" | "processed" | "failed">,
) {
  if (!campaign.total) return 0;
  const finished = campaign.processed + campaign.failed;
  return Math.min(100, Math.round((finished / campaign.total) * 100));
}

export const CAMPAIGN_STATUS_LABEL: Record<CampaignStatus, string> = {
  running: "Running",
  paused: "Paused",
  done: "Finished",
  failed: "Stopped",
};