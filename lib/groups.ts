import type { SupabaseClient } from "@supabase/supabase-js";

export type LeadGroup = {
  id: string;
  name: string;
  is_pinned: boolean;
  position: number;
  created_at: string;
  lead_count: number;
};

export type GroupRow = {
  id: string;
  name: string;
  is_pinned: boolean;
  position: number;
  created_at: string;
  lead_group_members?: { count: number }[] | null;
};

export const GROUP_SELECT =
  "id, name, is_pinned, position, created_at, lead_group_members(count)";

export function toLeadGroup(row: GroupRow): LeadGroup {
  return {
    id: row.id,
    name: row.name,
    is_pinned: row.is_pinned,
    position: row.position,
    created_at: row.created_at,
    lead_count: row.lead_group_members?.[0]?.count ?? 0,
  };
}

/** Pinned groups first, then newest first. */
export function sortGroups(groups: LeadGroup[]) {
  return [...groups].sort((a, b) => {
    if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
    return b.created_at.localeCompare(a.created_at);
  });
}

export async function listLeadGroups(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from("lead_groups")
    .select(GROUP_SELECT)
    .order("is_pinned", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) throw new Error(error.message);
  return sortGroups(((data ?? []) as GroupRow[]).map(toLeadGroup));
}

export async function createLeadGroup(
  supabase: SupabaseClient,
  name: string,
) {
  const { data, error } = await supabase
    .from("lead_groups")
    .insert({ name: name.trim() })
    .select(GROUP_SELECT)
    .single();

  if (error) throw new Error(error.message);
  return toLeadGroup(data as GroupRow);
}

export async function updateLeadGroup(
  supabase: SupabaseClient,
  id: string,
  patch: { name?: string; is_pinned?: boolean },
) {
  const { error } = await supabase
    .from("lead_groups")
    .update(patch)
    .eq("id", id);

  if (error) throw new Error(error.message);
}

export async function deleteLeadGroup(
  supabase: SupabaseClient,
  id: string,
) {
  const { error } = await supabase.from("lead_groups").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

const MEMBER_CHUNK = 400;

/** Adds leads to a group; leads already in it are left alone. */
export async function addLeadsToGroup(
  supabase: SupabaseClient,
  groupId: string,
  leadIds: string[],
) {
  for (let start = 0; start < leadIds.length; start += MEMBER_CHUNK) {
    const rows = leadIds
      .slice(start, start + MEMBER_CHUNK)
      .map((leadId) => ({ group_id: groupId, lead_id: leadId }));

    const { error } = await supabase
      .from("lead_group_members")
      .upsert(rows, {
        onConflict: "group_id,lead_id",
        ignoreDuplicates: true,
      });

    if (error) throw new Error(error.message);
  }
}

/** Removes leads from a group. The leads themselves are kept. */
export async function removeLeadsFromGroup(
  supabase: SupabaseClient,
  groupId: string,
  leadIds: string[],
) {
  for (let start = 0; start < leadIds.length; start += MEMBER_CHUNK) {
    const chunk = leadIds.slice(start, start + MEMBER_CHUNK);
    const { error } = await supabase
      .from("lead_group_members")
      .delete()
      .eq("group_id", groupId)
      .in("lead_id", chunk);

    if (error) throw new Error(error.message);
  }
}

export function formatGroupDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}