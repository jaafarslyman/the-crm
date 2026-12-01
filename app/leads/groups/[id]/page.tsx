import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import AppShell from "@/components/nav/app-shell";
import LeadsWorkspace from "@/components/leads/leads-workspace";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Lead group",
};

export default async function LeadGroupPage({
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

  const { data: group } = await supabase
    .from("lead_groups")
    .select("id, name")
    .eq("id", id)
    .maybeSingle();

  if (!group) notFound();

  return (
    <AppShell email={user.email ?? ""}>
      <LeadsWorkspace
        groupId={(group as { id: string }).id}
        groupName={(group as { name: string }).name}
      />
    </AppShell>
  );
}