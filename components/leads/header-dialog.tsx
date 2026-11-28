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
import {
  normalizeHeader,
  type ColumnType,
  type LeadColumn,
} from "@/lib/leads";
import { cn } from "@/lib/utils";

type HeaderDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  column: LeadColumn | null;
  columns: LeadColumn[];
  onSubmit: (
    name: string,
    isRequired: boolean,
    type: ColumnType,
  ) => Promise<void>;
};

const TYPES: { value: ColumnType; label: string; hint: string }[] = [
  { value: "text", label: "Text", hint: "Any value" },
  { value: "checkbox", label: "Checkbox", hint: "Checked or not" },
];

export default function HeaderDialog({
  open,
  onOpenChange,
  column,
  columns,
  onSubmit,
}: HeaderDialogProps) {
  const [name, setName] = useState("");
  const [isRequired, setIsRequired] = useState(false);
  const [type, setType] = useState<ColumnType>("text");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(column?.name ?? "");
    setIsRequired(column?.is_required ?? false);
    setType(column?.type ?? "text");
    setError(null);
  }, [open, column]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();

    if (!trimmed) {
      setError("Give the header a name.");
      return;
    }

    const duplicate = columns.some(
      (item) =>
        item.id !== column?.id &&
        normalizeHeader(item.name) === normalizeHeader(trimmed),
    );
    if (duplicate) {
      setError("You already have a header with that name.");
      return;
    }

    setError(null);
    setSaving(true);
    try {
      await onSubmit(trimmed, isRequired, type);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not save the header.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[460px]">
        <DialogHeader>
          <DialogTitle>{column ? "Edit header" : "Add a header"}</DialogTitle>
          <DialogDescription>
            Headers become the columns of your leads table and the fields of the
            add-lead form.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit}>
          <div className="flex flex-col gap-5 px-6 py-5">
            <Field label="Header name" htmlFor="header-name" required>
              <Input
                id="header-name"
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Email"
                maxLength={120}
              />
            </Field>

            <div className="flex flex-col gap-2">
              <span className="caption-style select-none text-soft">
                Column type
              </span>
              <div className="grid grid-cols-2 gap-0.5 rounded-lg bg-[#f5f5f7] p-0.5">
                {TYPES.map((option) => {
                  const active = type === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setType(option.value)}
                      aria-pressed={active}
                      className={cn(
                        "flex flex-col gap-0.5 rounded-[7px] px-3 py-2 text-left transition-all duration-150 ease-power3-out",
                        active
                          ? "bg-white shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                          : "text-soft hover:text-foreground",
                      )}
                    >
                      <span
                        className={cn(
                          "text-[12.5px] leading-none font-medium",
                          active ? "text-foreground" : "text-soft",
                        )}
                      >
                        {option.label}
                      </span>
                      <span className="text-[11px] leading-none text-faint">
                        {option.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <span className="caption-style select-none text-soft">
                Requirement
              </span>
              <div className="grid grid-cols-2 gap-0.5 rounded-lg bg-[#f5f5f7] p-0.5">
                {[
                  {
                    value: false,
                    label: "Optional",
                    hint: "Can stay empty",
                  },
                  {
                    value: true,
                    label: "Required",
                    hint: "Must be filled",
                  },
                ].map((option) => {
                  const active = isRequired === option.value;
                  return (
                    <button
                      key={option.label}
                      type="button"
                      onClick={() => setIsRequired(option.value)}
                      aria-pressed={active}
                      className={cn(
                        "flex flex-col gap-0.5 rounded-[7px] px-3 py-2 text-left transition-all duration-150 ease-power3-out",
                        active
                          ? "bg-white shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                          : "text-soft hover:text-foreground",
                      )}
                    >
                      <span
                        className={cn(
                          "text-[12.5px] leading-none font-medium",
                          active ? "text-foreground" : "text-soft",
                        )}
                      >
                        {option.label}
                      </span>
                      <span className="text-[11px] leading-none text-faint">
                        {option.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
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
              className="min-w-[92px]"
            >
              {saving ? (
                <Loader2 className="size-4 animate-spin" />
              ) : column ? (
                "Save header"
              ) : (
                "Add header"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}