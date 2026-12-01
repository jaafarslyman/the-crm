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
import { normalizeHeader } from "@/lib/leads";
import type { LeadGroup } from "@/lib/groups";

type GroupDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The group being renamed, or null to create a new one. */
  group: LeadGroup | null;
  groups: LeadGroup[];
  onSubmit: (name: string) => Promise<void>;
};

export default function GroupDialog({
  open,
  onOpenChange,
  group,
  groups,
  onSubmit,
}: GroupDialogProps) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(group?.name ?? "");
    setError(null);
  }, [open, group]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();

    if (!trimmed) {
      setError("Give the group a name.");
      return;
    }

    const duplicate = groups.some(
      (item) =>
        item.id !== group?.id &&
        normalizeHeader(item.name) === normalizeHeader(trimmed),
    );
    if (duplicate) {
      setError("A group with that name already exists.");
      return;
    }

    setError(null);
    setSaving(true);
    try {
      await onSubmit(trimmed);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not save the group.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{group ? "Rename group" : "New lead group"}</DialogTitle>
          <DialogDescription>
            Groups keep a set of leads together. Open a group to work on its
            leads in the same spreadsheet.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit}>
          <div className="flex flex-col gap-4 px-6 py-5">
            <Field label="Group name" htmlFor="group-name" required>
              <Input
                id="group-name"
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Insurance brokers"
                maxLength={120}
              />
            </Field>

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
              className="min-w-[92px]"
            >
              {saving ? (
                <Loader2 className="size-4 animate-spin" />
              ) : group ? (
                "Save"
              ) : (
                "Create group"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}