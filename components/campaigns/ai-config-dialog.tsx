"use client";

import { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";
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
import Tag from "@/components/_ui/tag";
import {
  FALLBACK_FREE_MODELS,
  formatResetAt,
  isModelParked,
  modelLabel,
} from "@/lib/ai";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

type ModelDraft = {
  model_id: string;
  unavailable_until: string | null;
  last_error: string | null;
};

type FreeModel = { id: string; name: string };

type AiConfigDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export default function AiConfigDialog({
  open,
  onOpenChange,
}: AiConfigDialogProps) {
  const [apiKey, setApiKey] = useState("");
  const [models, setModels] = useState<ModelDraft[]>([]);
  const [draft, setDraft] = useState("");
  const [freeModels, setFreeModels] = useState<FreeModel[]>(FALLBACK_FREE_MODELS);
  const [live, setLive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    setLoading(true);
    setError(null);
    setSaved(false);

    const supabase = getSupabaseBrowserClient();
    void Promise.all([
      supabase.from("ai_settings").select("api_key").maybeSingle(),
      supabase
        .from("ai_models")
        .select("model_id, position, unavailable_until, last_error")
        .order("position", { ascending: true }),
      fetch("/api/ai/models")
        .then((response) => (response.ok ? response.json() : null))
        .catch(() => null),
    ]).then(([settingsResult, modelsResult, listResult]) => {
      if (cancelled) return;

      if (settingsResult.error) setError(settingsResult.error.message);
      else setApiKey(settingsResult.data?.api_key ?? "");

      if (modelsResult.error) setError(modelsResult.error.message);
      else {
        setModels(
          (modelsResult.data ?? []).map((row) => ({
            model_id: row.model_id as string,
            unavailable_until: (row.unavailable_until as string | null) ?? null,
            last_error: (row.last_error as string | null) ?? null,
          })),
        );
      }

      if (listResult?.models?.length) {
        setFreeModels(listResult.models);
        setLive(Boolean(listResult.live));
      }

      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [open]);

  function addModel() {
    const id = draft.trim();
    if (!id) {
      setError("Type or pick a model id first.");
      return;
    }
    if (models.some((model) => model.model_id === id)) {
      setError("That model is already in the list.");
      return;
    }
    setError(null);
    setDraft("");
    setSaved(false);
    setModels((current) => [
      ...current,
      { model_id: id, unavailable_until: null, last_error: null },
    ]);
  }

  function moveModel(index: number, direction: -1 | 1) {
    const target = index + direction;
    setSaved(false);
    setModels((current) => {
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  }

  function removeModel(index: number) {
    setSaved(false);
    setModels((current) => current.filter((_, item) => item !== index));
  }

  async function handleSave() {
    setError(null);
    setSaving(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const {
        data: { user: current },
      } = await supabase.auth.getUser();

      if (!current) throw new Error("Sign in again to save the settings.");

      const { error: settingsError } = await supabase
        .from("ai_settings")
        .upsert(
          { user_id: current.id, api_key: apiKey.trim() },
          { onConflict: "user_id" },
        );

      if (settingsError) throw new Error(settingsError.message);

      const { error: clearError } = await supabase
        .from("ai_models")
        .delete()
        .eq("user_id", current.id);

      if (clearError) throw new Error(clearError.message);

      if (models.length) {
        const rows = models.map((model, index) => ({
          user_id: current.id,
          model_id: model.model_id.trim(),
          position: index,
          unavailable_until: model.unavailable_until,
          last_error: model.last_error,
        }));

        const { error: insertError } = await supabase
          .from("ai_models")
          .insert(rows);

        if (insertError) throw new Error(insertError.message);
      }

      setSaved(true);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not save the AI settings.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[540px]">
        <DialogHeader>
          <DialogTitle>AI settings</DialogTitle>
          <DialogDescription>
            One OpenRouter key, then the models to try in order. If a model runs
            out of context, tokens or quota it is parked until midnight and the
            next one takes over.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-5 px-6 py-5">
          <Field
            label="OpenRouter API key"
            htmlFor="openrouter-key"
            hint="Stored in your own Supabase project. Free models work with a free key."
          >
            <Input
              id="openrouter-key"
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(event) => {
                setApiKey(event.target.value);
                setSaved(false);
              }}
              placeholder="sk-or-v1-..."
            />
          </Field>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="caption-style text-soft">Models</span>
              <span className="caption-style text-subtle">
                {models.length
                  ? `1 primary · ${Math.max(0, models.length - 1)} fallback`
                  : "No model yet"}
              </span>
            </div>

            {loading ? (
              <div className="flex items-center justify-center py-6">
                <Loader2 className="size-4 animate-spin text-faint" />
              </div>
            ) : models.length === 0 ? (
              <p className="rounded-lg border border-dashed border-line-strong px-3 py-4 text-center text-[12px] leading-[1.5] text-subtle">
                Add the model that should do the work, then any fallbacks.
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {models.map((model, index) => {
                  const parked = isModelParked(model.unavailable_until);
                  return (
                    <li
                      key={`${model.model_id}-${index}`}
                      className="flex items-center gap-2 rounded-lg border border-border bg-white px-2.5 py-2"
                    >
                      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[#f5f5f7] text-[10.5px] font-medium text-soft tabular-nums">
                        {index + 1}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] leading-none font-medium text-foreground">
                          {modelLabel(model.model_id)}
                        </span>
                        <span className="mt-1 block truncate text-[11px] leading-none text-subtle">
                          {model.model_id}
                        </span>
                      </span>

                      {parked && (
                        <Tag tone="amber" size="sm" className="shrink-0">
                          Back {formatResetAt(model.unavailable_until)}
                        </Tag>
                      )}
                      {!parked && index === 0 && (
                        <Tag tone="green" size="sm" className="shrink-0">
                          Primary
                        </Tag>
                      )}

                      <span className="flex shrink-0 items-center">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => moveModel(index, -1)}
                          disabled={index === 0}
                          aria-label="Move up"
                          title="Move up"
                        >
                          <ArrowUp className="size-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => moveModel(index, 1)}
                          disabled={index === models.length - 1}
                          aria-label="Move down"
                          title="Move down"
                        >
                          <ArrowDown className="size-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => removeModel(index)}
                          aria-label="Remove model"
                          title="Remove model"
                          className="text-faint hover:text-danger"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <span className="caption-style text-soft">Add a model</span>
            <div className="flex items-center gap-2">
              <Input
                list="free-models"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addModel();
                  }
                }}
                placeholder="Pick one or type a model id"
              />
              <Button variant="secondary" size="md" onClick={addModel}>
                <Plus className="size-3.5" />
                Add
              </Button>
            </div>
            <datalist id="free-models">
              {freeModels.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.name}
                </option>
              ))}
            </datalist>
            <span className="caption-style text-subtle">
              {live
                ? "Free models from OpenRouter, most capable first."
                : "Showing a built-in list of free models. Type any id OpenRouter accepts."}
            </span>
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
            {saved ? "Close" : "Cancel"}
          </Button>
          <Button
            variant="primary"
            size="md"
            onClick={() => void handleSave()}
            disabled={saving}
            className="min-w-[104px]"
          >
            {saving ? <Loader2 className="size-4 animate-spin" /> : "Save settings"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}