import { NextResponse } from "next/server";
import {
  FALLBACK_FREE_MODELS,
  OPENROUTER_MODELS_URL,
} from "@/lib/ai";

export const dynamic = "force-dynamic";

type OpenRouterModel = {
  id?: string;
  name?: string;
  context_length?: number;
  pricing?: { prompt?: string; completion?: string };
};

function isFree(model: OpenRouterModel) {
  if (model.id?.endsWith(":free")) return true;
  const prompt = Number(model.pricing?.prompt ?? "1");
  const completion = Number(model.pricing?.completion ?? "1");
  return prompt === 0 && completion === 0;
}

/** The free models OpenRouter currently offers, for the model picker. */
export async function GET() {
  try {
    const response = await fetch(OPENROUTER_MODELS_URL, {
      headers: { Accept: "application/json" },
      next: { revalidate: 3600 },
    });

    if (!response.ok) throw new Error(`OpenRouter answered ${response.status}`);

    const payload = (await response.json()) as { data?: OpenRouterModel[] };
    const models = (payload.data ?? [])
      .filter((model) => model.id && isFree(model))
      .map((model) => ({
        id: model.id as string,
        name: model.name?.replace(/\s*\(free\)\s*$/i, "") ?? model.id!,
        context_length: model.context_length ?? null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    if (!models.length) throw new Error("OpenRouter returned no free models");
    return NextResponse.json({ models, live: true });
  } catch {
    return NextResponse.json({
      models: FALLBACK_FREE_MODELS.map((model) => ({
        ...model,
        context_length: null,
      })),
      live: false,
    });
  }
}