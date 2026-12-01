"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import Button from "@/components/_ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/_ui/dialog";
import Field from "@/components/_ui/field";
import { Input } from "@/components/_ui/input";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  addLeadsToGroup,
  createLeadGroup,
  type LeadGroup,
} from "@/lib/groups";
import { cn } from "@/lib/utils";

type AddToGroupDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: LeadGroup[];
  leadIds: string[];
  onDone: () => void;
};

export default function AddToGroupDialog({
  open,
  onOpenChange,
  groups,
  leadIds,
  onDone,
}: AddToGroupDialogProps) {
  const [target, setTarget] = useState<string>("new");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTarget(groups[0]?.id ?? "new");
    setName("");
    setError(null);
  }, [open, groups]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!leadIds.length) {
      setError("Select at least one lead first.");
      return;
    }

    setError(null);
    setSaving(true);
    try {
      const supabase = getSupabaseBrowserClient();
      let groupId = target;

      if (target === "new") {
        const trimmed = name.trim();
        if (!trimmed) throw new Error("Give the new group a name.");
        const created = await createLeadGroup(supabase, trimmed);
        groupId = created.id;
      }

      await addLeadsToGroup(supabase, groupId, leadIds);
      onDone();
      onOpenChange(false);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not add the leads.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Add to a lead group</DialogTitle>
          <DialogDescription>
            {leadIds.length.toLocaleString()}{" "}
            {leadIds.length === 1 ? "lead" : "leads"} will be added to the group
            you pick. They stay in the full table too.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit}>
          <div className="flex flex-col gap-4 px-6 py-5">
            {groups.length > 0 && (
              <div className="flex max-h-[220px] flex-col gap-1 overflow-auto">
                {groups.map((group) => (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => setTarget(group.id)}
                    aria-pressed={target === group.id}
                    className={cn(
                      "flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors duration-150 ease-power3-out",
                      target === group.id
                        ? "border-line-strong bg-[#f5f5f7]"
                        : "border-transparent hover:bg-[#fafafa]",
                    )}
                  >
                    <span className="truncate text-[13px] leading-none font-medium">
                      {group.name}
                    </span>
                    <span className="shrink-0 text-[11.5px] leading-none text-subtle">
                      {group.lead_count.toLocaleString()}{" "}
                      {group.lead_count === 1 ? "lead" : "leads"}
                    </span>
                  </button>
                ))}
              </div>
            )}

            <div
              className={cn(
                "flex flex-col gap-3 rounded-lg border px-3 py-3 transition-colors duration-150",
                target === "new"
                  ? "border-line-strong bg-[#f5f5f7]"
                  : "border-transparent",
              )}
            >
              <button
                type="button"
                onClick={() => setTarget("new")}
                aria-pressed={target === "new"}
                className="text-left text-[13px] leading-none font-medium"
              >
                Create a new group
              </button>

              {target === "new" && (
                <Field label="Group name" htmlFor="new-group-name">
                  <Input
                    id="new-group-name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="e.g. Commercial brokers"
                    maxLength={120}
                    autoFocus
                  />
                </Field>
              )}
            </div>

            {error && (
              <p
                role="alert"
                className="rounded-lg bg-[#fef2f2] px-3 py-2.5 text-[12px] leading-[1.4] text-danger"
              >
                {error}
              </p>
            )}
          </div>

          <DialogFooter>
            <Button
              variant="secondary"
              size="md"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={saving}
              className="min-w-[110px]"
            >
              {saving ? <Loader2 className="size-4 animate-spin" /> : "Add leads"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}