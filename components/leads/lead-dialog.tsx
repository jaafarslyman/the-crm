"use client";

import { useEffect, useState } from "react";
import { Loader2, Plus, X } from "lucide-react";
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
  missingRequiredColumns,
  rowCellKey,
  type Lead,
  type LeadColumn,
  type LeadDraft,
} from "@/lib/leads";

type LeadDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  columns: LeadColumn[];
  lead: Lead | null;
  onSubmit: (values: LeadDraft) => Promise<void>;
  /** Called instead of saving when a headerless row becomes the headers. */
  onCreateHeaders?: (names: string[]) => Promise<void>;
};

export default function LeadDialog({
  open,
  onOpenChange,
  columns,
  lead,
  onSubmit,
  onCreateHeaders,
}: LeadDialogProps) {
  const [values, setValues] = useState<LeadDraft>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // A table with no headers has no fields: the lead is typed as a row of
  // values, which can then become the headers instead.
  const [cells, setCells] = useState<string[]>(["", "", ""]);
  const [askHeaders, setAskHeaders] = useState(false);

  useEffect(() => {
    if (!open) return;
    const next: LeadDraft = {};
    columns.forEach((column) => {
      next[column.id] = lead?.values[column.id] ?? "";
    });
    setValues(next);
    setCells(["", "", ""]);
    setAskHeaders(false);
    setErrors({});
    setFormError(null);
  }, [open, lead, columns]);

  function filledCells() {
    return cells.map((cell) => cell.trim()).filter(Boolean);
  }

  const leadValues = (): LeadDraft => {
    const draft: LeadDraft = {};
    cells.forEach((cell, index) => {
      const value = cell.trim();
      if (value) draft[rowCellKey(index)] = value;
    });
    return draft;
  };

  async function saveAsHeaders() {
    setFormError(null);
    if (!filledCells().length) {
      setFormError("Enter at least one value first.");
      return;
    }
    if (!onCreateHeaders) return;

    setSaving(true);
    try {
      await onCreateHeaders(filledCells());
      onOpenChange(false);
    } catch (caught) {
      setFormError(
        caught instanceof Error
          ? caught.message
          : "Could not add the headers.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function saveWithoutHeaders() {
    setFormError(null);
    if (!filledCells().length) {
      setFormError("Enter at least one value first.");
      return;
    }

    setSaving(true);
    try {
      await onSubmit(leadValues());
    } catch (caught) {
      setFormError(
        caught instanceof Error ? caught.message : "Could not save the lead.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    if (!columns.length) {
      if (!filledCells().length) {
        setFormError("Enter at least one value for this lead.");
        return;
      }
      // The table has no headers, so this row could be either one.
      setAskHeaders(true);
      return;
    }

    const trimmed: LeadDraft = {};
    columns.forEach((column) => {
      trimmed[column.id] = (values[column.id] ?? "").trim();
    });

    const missing = missingRequiredColumns(columns, trimmed);
    if (missing.length) {
      setErrors(
        Object.fromEntries(
          missing.map((column) => [column.id, "This field is required."]),
        ),
      );
      return;
    }

    setErrors({});
    setSaving(true);
    try {
      await onSubmit(trimmed);
    } catch (caught) {
      setFormError(
        caught instanceof Error ? caught.message : "Could not save the lead.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[540px]">
        <DialogHeader>
          <DialogTitle>{lead ? "Edit lead" : "Add a single lead"}</DialogTitle>
          <DialogDescription>
            {lead
              ? "Update the fields for this lead."
              : columns.length
                ? "Fill in the fields below. Required headers are marked with a dot."
                : "This table has no headers yet. Type the values of the lead below and choose whether they become the headers."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit}>
          <div className="flex max-h-[55vh] flex-col gap-4 overflow-y-auto px-6 py-5">
            {!columns.length && (
              <div className="flex flex-col gap-3">
                {cells.map((cell, index) => (
                  <div key={index} className="flex items-center gap-2">
                    <Input
                      value={cell}
                      onChange={(event) =>
                        setCells((current) =>
                          current.map((value, position) =>
                            position === index ? event.target.value : value,
                          ),
                        )
                      }
                      placeholder={`Value ${index + 1}`}
                      className="h-10"
                      disabled={saving}
                    />
                    <button
                      type="button"
                      aria-label={`Remove value ${index + 1}`}
                      onClick={() =>
                        setCells((current) =>
                          current.filter((_, position) => position !== index),
                        )
                      }
                      disabled={cells.length === 1 || saving}
                      className="flex size-8 shrink-0 items-center justify-center rounded-lg text-soft transition-colors hover:bg-[#f5f5f7] hover:text-foreground disabled:opacity-40"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setCells((current) => [...current, ""])}
                  disabled={saving}
                  className="self-start"
                >
                  <Plus className="size-3.5" />
                  Add value
                </Button>

                {askHeaders && (
                  <div className="rounded-xl border border-border bg-[#fbfbfd] px-4 py-3">
                    <p className="text-[12.5px] font-medium text-foreground">
                      Use this row as the headers?
                    </p>
                    <p className="mt-1 text-[11.5px] leading-[1.45] text-soft">
                      These values can name the table&apos;s columns, or be saved
                      as one lead without headers.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        onClick={() => void saveAsHeaders()}
                        disabled={saving}
                      >
                        Use as headers
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => void saveWithoutHeaders()}
                        disabled={saving}
                      >
                        Add lead without headers
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {columns.map((column) => (
              <Field
                key={column.id}
                label={column.name}
                htmlFor={`lead-${column.id}`}
                required={column.is_required}
                error={errors[column.id]}
                trailing={
                  column.is_required ? undefined : (
                    <span className="text-[11px] text-faint">Optional</span>
                  )
                }
              >
                {column.type === "checkbox" ? (
                  <label
                    className="flex h-10 cursor-pointer items-center gap-2.5 rounded-lg border border-[#d2d2d7] bg-white px-3"
                  >
                    <input
                      id={`lead-${column.id}`}
                      type="checkbox"
                      checked={values[column.id] === "true"}
                      onChange={(event) =>
                        setValues((current) => ({
                          ...current,
                          [column.id]: event.target.checked
                            ? "true"
                            : "false",
                        }))
                      }
                      aria-invalid={Boolean(errors[column.id])}
                      className="size-[15px] cursor-pointer accent-[#1d1d1f]"
                    />
                    <span className="text-[13px] text-soft">
                      {values[column.id] === "true" ? "Checked" : "Unchecked"}
                    </span>
                  </label>
                ) : (
                  <Input
                    id={`lead-${column.id}`}
                    value={values[column.id] ?? ""}
                    onChange={(event) =>
                      setValues((current) => ({
                        ...current,
                        [column.id]: event.target.value,
                      }))
                    }
                    aria-invalid={Boolean(errors[column.id])}
                    className={
                      errors[column.id]
                        ? "border-danger/60 focus-visible:border-danger"
                        : undefined
                    }
                    placeholder={`Add ${column.name.toLowerCase()}`}
                  />
                )}
              </Field>
            ))}

            {formError && (
              <p
                role="alert"
                className="rounded-lg bg-[#fef2f2] px-3 py-2.5 text-[12px] leading-[1.4] text-danger"
              >
                {formError}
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
              ) : lead ? (
                "Save changes"
              ) : columns.length ? (
                "Add lead"
              ) : (
                "Continue"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
