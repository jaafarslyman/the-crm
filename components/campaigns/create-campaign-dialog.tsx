"use client";

import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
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
import { Textarea } from "@/components/_ui/textarea";
import { createCampaign, fetchScopedLeads } from "@/lib/campaigns";
import type { LeadGroup } from "@/lib/groups";
import type { LeadColumn } from "@/lib/leads";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

type CreateCampaignDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: LeadGroup[];
  columns: LeadColumn[];
  onCreated: (id: string) => void;
};

const EXAMPLE_PROMPT =
  "Sort what type of insurance brokerage this lead is — b2b, commercial, health, personal lines, etc. Answer with just the niche.";

export default function CreateCampaignDialog({
  open,
  onOpenChange,
  groups,
  columns,
  onCreated,
}: CreateCampaignDialogProps) {
  const [name, setName] = useState("");
  const [groupId, setGroupId] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [prompt, setPrompt] = useState("");
  const [outputColumnId, setOutputColumnId] = useState("");
  const [newColumnName, setNewColumnName] = useState("AI result");
  const [overwrite, setOverwrite] = useState(false);
  const [scan, setScan] = useState<{ key: string; filled: string[] } | null>(
    null,
  );
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(`Filtration ${new Date().toLocaleDateString()}`);
    setGroupId(groups[0]?.id ?? "");
    setSelected(columns.map((column) => column.id));
    setPrompt("");
    setOutputColumnId("");
    setNewColumnName("AI result");
    setOverwrite(false);
    setScan(null);
    setProgress(null);
    setError(null);
  }, [open, groups, columns]);

  // Which of the headers already hold values for the leads this campaign will
  // process — an existing header with data needs the overwrite question.
  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    const key = groupId;

    fetchScopedLeads(getSupabaseBrowserClient(), key || null)
      .then((leads) => {
        if (cancelled) return;
        const filled = columns
          .filter((column) =>
            leads.some((lead) => (lead.values?.[column.id] ?? "").trim() !== ""),
          )
          .map((column) => column.id);
        setScan({ key, filled });
      })
      .catch(() => {
        if (!cancelled) setScan({ key, filled: [] });
      });

    return () => {
      cancelled = true;
    };
  }, [open, groupId, columns]);

  const columnFilled =
    Boolean(outputColumnId) &&
    scan?.key === groupId &&
    (scan?.filled.includes(outputColumnId) ?? false);

  const outputColumnName = outputColumnId
    ? (columns.find((column) => column.id === outputColumnId)?.name ?? "header")
    : "";

  const blocked = columnFilled && !overwrite;

  function chooseOutputColumn(id: string) {
    setOutputColumnId(id);
    setOverwrite(false);
    setError(null);
  }

  function toggleColumn(id: string) {
    setSelected((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selected.length) {
      setError("Choose at least one header to send with each lead.");
      return;
    }
    if (!prompt.trim()) {
      setError("Write the prompt n8n should follow for every lead.");
      return;
    }
    if (!outputColumnId && !newColumnName.trim()) {
      setError("Name the column the answers go into.");
      return;
    }
    if (blocked) {
      setError(
        `“${outputColumnName}” already has values. Pick a new, empty header — or allow overwriting it.`,
      );
      return;
    }

    setError(null);
    setSaving(true);
    setProgress(null);

    try {
      const id = await createCampaign(getSupabaseBrowserClient(), {
        name: name.trim() || "Filtration",
        groupId: groupId || null,
        prompt: prompt.trim(),
        columnIds: selected,
        outputColumnId: outputColumnId || null,
        newOutputColumnName: outputColumnId ? null : newColumnName.trim(),
        overwriteExisting: overwrite,
        onProgress: (done, total) => setProgress({ done, total }),
      });

      onCreated(id);
      onOpenChange(false);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not create the campaign.",
      );
    } finally {
      setSaving(false);
      setProgress(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[600px]">
        <DialogHeader>
          <DialogTitle>New filtration campaign</DialogTitle>
          <DialogDescription>
            Pick the leads, the headers to send, and what n8n should do. The
            campaign is handed to your n8n webhook as one batch.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit}>
          <div className="flex flex-col gap-5 px-6 py-5">
            <Field label="Campaign name" htmlFor="campaign-name">
              <Input
                id="campaign-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={160}
              />
            </Field>

            <Field
              label="Leads to process"
              htmlFor="campaign-group"
              hint="Groups are managed on the leads page."
            >
              <select
                id="campaign-group"
                value={groupId}
                onChange={(event) => setGroupId(event.target.value)}
                className="h-9 w-full cursor-pointer rounded-lg border border-line-strong bg-white px-3 text-[13.5px] text-foreground outline-none focus-visible:border-[#86868b]"
              >
                <option value="">All leads</option>
                {groups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.name} ({group.lead_count})
                  </option>
                ))}
              </select>
            </Field>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="caption-style text-soft">
                  Headers sent with each lead
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSelected(
                      selected.length === columns.length
                        ? []
                        : columns.map((column) => column.id),
                    )
                  }
                  className="caption-style text-subtle underline decoration-from-font underline-offset-2 hover:text-foreground"
                >
                  {selected.length === columns.length ? "Clear all" : "Select all"}
                </button>
              </div>

              <div className="flex max-h-[148px] flex-wrap gap-1.5 overflow-auto rounded-lg border border-line-strong p-2">
                {columns.length === 0 && (
                  <span className="caption-style px-1 py-1 text-subtle">
                    Add headers on the leads page first.
                  </span>
                )}
                {columns.map((column) => {
                  const active = selected.includes(column.id);
                  return (
                    <button
                      key={column.id}
                      type="button"
                      onClick={() => toggleColumn(column.id)}
                      aria-pressed={active}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11.5px] leading-none transition-colors duration-150",
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-line-strong bg-white text-soft hover:text-foreground",
                      )}
                    >
                      {active && <Check className="size-3" />}
                      {column.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <Field
              label="Prompt"
              htmlFor="campaign-prompt"
              hint="Sent once with the batch, next to the leads and where the answers go."
            >
              <Textarea
                id="campaign-prompt"
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder={EXAMPLE_PROMPT}
                className="min-h-[104px]"
                maxLength={8000}
              />
            </Field>

            <div className="flex flex-col gap-2">
              <span className="caption-style text-soft">
                Where the answer goes
              </span>
              <div className="flex flex-col gap-2 sm:flex-row">
                <select
                  value={outputColumnId}
                  onChange={(event) => chooseOutputColumn(event.target.value)}
                  aria-label="Answer column"
                  className="h-9 min-w-0 flex-1 cursor-pointer rounded-lg border border-line-strong bg-white px-3 text-[13.5px] text-foreground outline-none focus-visible:border-[#86868b]"
                >
                  <option value="">Create a new header</option>
                  {columns.map((column) => (
                    <option key={column.id} value={column.id}>
                      {column.name}
                    </option>
                  ))}
                </select>

                {!outputColumnId && (
                  <Input
                    value={newColumnName}
                    onChange={(event) => setNewColumnName(event.target.value)}
                    aria-label="New header name"
                    placeholder="AI result"
                    className="sm:max-w-[200px]"
                    maxLength={120}
                  />
                )}
              </div>

              {columnFilled ? (
                <div className="flex flex-col gap-2 rounded-lg border border-[#fde9c8] bg-[#fffbeb] px-3 py-2.5">
                  <p className="text-[12px] leading-[1.45] text-[#a16207]">
                    “{outputColumnName}” already has values in it. Overwrite them
                    with the research results?
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setOverwrite(true)}
                      aria-pressed={overwrite}
                      className={cn(
                        "inline-flex items-center rounded-full border px-2.5 py-1 text-[11.5px] leading-none transition-colors duration-150",
                        overwrite
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-line-strong bg-white text-soft hover:text-foreground",
                      )}
                    >
                      Yes, overwrite them
                    </button>
                    <button
                      type="button"
                      onClick={() => setOverwrite(false)}
                      aria-pressed={!overwrite}
                      className={cn(
                        "inline-flex items-center rounded-full border px-2.5 py-1 text-[11.5px] leading-none transition-colors duration-150",
                        !overwrite
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-line-strong bg-white text-soft hover:text-foreground",
                      )}
                    >
                      No
                    </button>
                  </div>
                  {blocked && (
                    <p className="caption-style text-subtle">
                      Pick an empty header, or create a new one, to continue.
                    </p>
                  )}
                </div>
              ) : (
                <span className="caption-style text-subtle">
                  Each answer is written into this header on the lead itself.
                </span>
              )}
            </div>

            {progress && (
              <p className="caption-style text-soft">
                Preparing leads {progress.done.toLocaleString()} /{" "}
                {progress.total.toLocaleString()}…
              </p>
            )}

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
              disabled={saving || blocked}
              className="min-w-[132px]"
            >
              {saving ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                "Create campaign"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
