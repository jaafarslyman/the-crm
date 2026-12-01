"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import Button from "@/components/_ui/button";
import ConfirmDialog from "@/components/leads/confirm-dialog";
import GroupDialog from "@/components/leads/group-dialog";
import LeadGroupsView from "@/components/leads/lead-groups-view";
import LeadsWorkspace from "@/components/leads/leads-workspace";
import {
  createLeadGroup,
  deleteLeadGroup,
  listLeadGroups,
  updateLeadGroup,
  type LeadGroup,
} from "@/lib/groups";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

type LeadsHomeProps = {
  initialGroups: LeadGroup[];
  totalLeads: number;
  /** `?all=1` shows the full table even when groups exist. */
  showAll: boolean;
  groupsError: string | null;
};

export default function LeadsHome({
  initialGroups,
  totalLeads,
  showAll,
  groupsError,
}: LeadsHomeProps) {
  const router = useRouter();
  const supabase = useMemo(() => getSupabaseBrowserClient(), []);
  const [groups, setGroups] = useState(initialGroups);
  const [dialog, setDialog] = useState<{ group: LeadGroup | null } | null>(null);
  const [groupToDelete, setGroupToDelete] = useState<LeadGroup | null>(null);
  const [error, setError] = useState<string | null>(groupsError);

  async function refresh() {
    try {
      setGroups(await listLeadGroups(supabase));
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not load the groups.",
      );
    }
    router.refresh();
  }

  async function togglePin(group: LeadGroup) {
    setGroups((current) =>
      current.map((item) =>
        item.id === group.id ? { ...item, is_pinned: !item.is_pinned } : item,
      ),
    );
    try {
      await updateLeadGroup(supabase, group.id, { is_pinned: !group.is_pinned });
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not pin the group.",
      );
    }
    await refresh();
  }

  const headerSlot = (
    <>
      {groups.length > 0 && (
        <Button variant="ghost" size="md" href={showAll ? "/leads" : "/leads?all=1"}>
          {showAll ? "Groups" : `All leads (${totalLeads.toLocaleString()})`}
        </Button>
      )}
      <Button
        variant="secondary"
        size="md"
        onClick={() => setDialog({ group: null })}
      >
        <Plus className="size-3.5" />
        New group
      </Button>
    </>
  );

  const dialogNode = (
    <>
      <GroupDialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        group={dialog?.group ?? null}
        groups={groups}
        onSubmit={async (name) => {
          if (dialog?.group) {
            await updateLeadGroup(supabase, dialog.group.id, { name });
          } else {
            await createLeadGroup(supabase, name);
          }
          setDialog(null);
          await refresh();
        }}
      />

      <ConfirmDialog
        open={groupToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setGroupToDelete(null);
        }}
        title="Delete this group?"
        description={
          groupToDelete
            ? `“${groupToDelete.name}” will be removed. Its ${groupToDelete.lead_count.toLocaleString()} ${
                groupToDelete.lead_count === 1 ? "lead stays" : "leads stay"
              } in the table and only the group goes away.`
            : ""
        }
        onConfirm={async () => {
          if (!groupToDelete) return;
          await deleteLeadGroup(supabase, groupToDelete.id);
          setGroupToDelete(null);
          await refresh();
        }}
      />
    </>
  );

  if (groups.length === 0 || showAll) {
    return (
      <>
        <LeadsWorkspace
          headerSlot={headerSlot}
          groups={groups}
          onGroupsChanged={() => void refresh()}
        />
        {dialogNode}
      </>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-5 sm:px-6">
        <h1 className="truncate text-[15px] leading-none font-semibold tracking-[-0.01em]">
          Lead groups
        </h1>
        <div className="flex shrink-0 items-center gap-2">{headerSlot}</div>
      </header>

      <main className="min-h-0 flex-1 overflow-auto">
        {error && (
          <div className="mx-5 mt-4 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3 py-2.5 sm:mx-6">
            <p className="text-[12px] leading-[1.45] text-[#b42318]">{error}</p>
          </div>
        )}

        {groups.length === 0 ? (
          <div className="flex h-full items-center justify-center px-6 pb-16">
            <div className="flex max-w-[320px] flex-col items-center text-center">
              <h2 className="text-[15px] leading-none font-semibold">
                No lead groups yet
              </h2>
              <p className="mt-2 text-[12.5px] leading-[1.5] text-soft">
                Create a group to keep part of your table together — for
                example every lead you have spoken to.
              </p>
              <Button
                variant="primary"
                size="md"
                className="mt-5"
                onClick={() => setDialog({ group: null })}
              >
                <Plus className="size-4" />
                New group
              </Button>
            </div>
          </div>
        ) : (
          <LeadGroupsView
            groups={groups}
            onRename={(group) => setDialog({ group })}
            onDelete={setGroupToDelete}
            onTogglePin={(group) => void togglePin(group)}
          />
        )}
      </main>

      {dialogNode}
    </div>
  );
}