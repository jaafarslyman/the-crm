import type { Metadata } from "next";
import { redirect } from "next/navigation";
import AppShell from "@/components/nav/app-shell";
import LeadsHome from "@/components/leads/leads-home";
import { GROUP_SELECT, sortGroups, toLeadGroup, type GroupRow } from "@/lib/groups";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Leads",
};

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<{ all?: string }>;
}) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const { all } = await searchParams;

  const [groupResult, countResult] = await Promise.all([
    supabase
      .from("lead_groups")
      .select(GROUP_SELECT)
      .order("is_pinned", { ascending: false })
      .order("created_at", { ascending: false }),
    supabase.from("leads").select("id", { count: "exact", head: true }),
  ]);

  const groups = groupResult.error
    ? []
    : sortGroups(((groupResult.data ?? []) as GroupRow[]).map(toLeadGroup));

  return (
    <AppShell email={user.email ?? ""}>
      <LeadsHome
        initialGroups={groups}
        totalLeads={countResult.count ?? 0}
        showAll={all === "1"}
        groupsError={groupResult.error?.message ?? null}
      />
    </AppShell>
  );
}