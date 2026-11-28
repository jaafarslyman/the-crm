import type { Metadata } from "next";
import { redirect } from "next/navigation";
import LeadsWorkspace from "@/components/leads/leads-workspace";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Leads",
};

export default async function LeadsPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  return <LeadsWorkspace email={user.email ?? ""} />;
}
