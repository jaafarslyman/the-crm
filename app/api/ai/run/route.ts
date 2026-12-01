import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  OPENROUTER_CHAT_URL,
  classifyAiFailure,
  nextMidnightIso,
} from "@/lib/ai";

export const dynamic = "force-dynamic";

/** One lead is worth waiting for; slower than this is a stalled provider. */
const TIMEOUT_MS = 90_000;
const MAX_TOKENS = 600;

type Campaign = {
  id: string;
  name: string;
  prompt: string;
  status: string;
  total: number;
  processed: number;
  failed: number;
  output_column_id: string | null;
};

type Item = {
  id: string;
  lead_id: string | null;
  status: string;
  input: Record<string, string> | null;
};

type ModelRow = {
  id: string;
  model_id: string;
  position: number;
  unavailable_until: string | null;
  last_error: string | null;
};

class ModelFailure extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function systemPrompt() {
  return [
    "You are a data-enrichment assistant working through one lead at a time for a personal CRM.",
    "Answer only with the final value for the requested column.",
    "No preamble, no explanation, no surrounding quotes, no markdown, no code fences.",
    "Keep the answer to one short line unless the task explicitly asks for more.",
  ].join(" ");
}

function userPrompt(campaign: Campaign, item: Item) {
  const fields = Object.entries(item.input ?? {})
    .map(([name, value]) => `${name}: ${value?.trim() ? value : "(empty)"}`)
    .join("\n");

  return `${campaign.prompt.trim()}\n\nLead:\n${fields}`;
}

async function callModel(
  apiKey: string,
  modelId: string,
  messages: { role: "system" | "user"; content: string }[],
  origin: string,
) {
  let response: Response;

  try {
    response = await fetch(OPENROUTER_CHAT_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": origin,
        "X-Title": "Personal CRM",
      },
      body: JSON.stringify({
        model: modelId,
        messages,
        temperature: 0.2,
        max_tokens: MAX_TOKENS,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (caught) {
    // Status 0: the request never got an answer (offline, DNS, timeout).
    const message =
      caught instanceof Error ? caught.message : "The request failed.";
    throw new ModelFailure(0, message);
  }

  const text = await response.text();
  let payload: {
    error?: { message?: string; code?: number };
    choices?: { message?: { content?: string } }[];
  } | null = null;

  try {
    payload = JSON.parse(text);
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw new ModelFailure(
      response.status,
      payload?.error?.message?.slice(0, 500) ||
        `OpenRouter answered ${response.status}.`,
    );
  }

  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new ModelFailure(502, "The model returned an empty answer.");
  }

  return content.trim();
}

/** A reset time only helps if it is soon and in the future. */
function resetAtFrom(value: unknown) {
  if (typeof value === "string") {
    const time = new Date(value).getTime();
    const now = Date.now();
    if (!Number.isNaN(time) && time > now && time <= now + 48 * 3600_000) {
      return new Date(time).toISOString();
    }
  }
  return nextMidnightIso();
}

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  }

  let body: { campaignId?: string; itemId?: string; resetAt?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const campaignId = body.campaignId;
  const itemId = body.itemId;
  if (!campaignId || !itemId) {
    return NextResponse.json(
      { error: "A campaign and an item are required." },
      { status: 400 },
    );
  }

  const [{ data: campaignRow }, { data: itemRow }, { data: settings }] =
    await Promise.all([
      supabase
        .from("filtration_campaigns")
        .select(
          "id, name, prompt, status, total, processed, failed, output_column_id",
        )
        .eq("id", campaignId)
        .maybeSingle(),
      supabase
        .from("filtration_items")
        .select("id, lead_id, status, input")
        .eq("id", itemId)
        .maybeSingle(),
      supabase.from("ai_settings").select("api_key").maybeSingle(),
    ]);

  const campaign = campaignRow as Campaign | null;
  const item = itemRow as Item | null;

  if (!campaign || !item) {
    return NextResponse.json(
      { error: "That campaign item no longer exists." },
      { status: 404 },
    );
  }

  if (campaign.status !== "running") {
    return NextResponse.json(
      { error: "This campaign is paused." },
      { status: 409 },
    );
  }

  if (item.status === "done") {
    return NextResponse.json({ error: "That lead is already done." }, { status: 409 });
  }

  const apiKey = settings?.api_key?.trim();
  if (!apiKey) {
    await supabase
      .from("filtration_campaigns")
      .update({
        status: "failed",
        last_error: "No OpenRouter API key is configured.",
      })
      .eq("id", campaign.id);

    return NextResponse.json(
      { error: "Add your OpenRouter API key in the AI settings first." },
      { status: 400 },
    );
  }

  const { data: modelRows, error: modelError } = await supabase
    .from("ai_models")
    .select("id, model_id, position, unavailable_until, last_error")
    .order("position", { ascending: true });

  if (modelError) {
    return NextResponse.json({ error: modelError.message }, { status: 500 });
  }

  const models = (modelRows ?? []) as ModelRow[];
  if (!models.length) {
    await supabase
      .from("filtration_campaigns")
      .update({
        status: "failed",
        last_error: "No AI model is configured.",
      })
      .eq("id", campaign.id);

    return NextResponse.json(
      { error: "Add a model in the AI settings first." },
      { status: 400 },
    );
  }

  const now = Date.now();
  const available = models.filter((model) => {
    if (!model.unavailable_until) return true;
    const until = new Date(model.unavailable_until).getTime();
    return Number.isNaN(until) || until <= now;
  });

  const resetAt = resetAtFrom(body.resetAt);
  const messages: { role: "system" | "user"; content: string }[] = [
    { role: "system", content: systemPrompt() },
    { role: "user", content: userPrompt(campaign, item) },
  ];
  const origin = new URL(request.url).origin;

  if (!available.length) {
    const nextUp = models
      .map((model) => model.unavailable_until)
      .filter(Boolean)
      .sort()[0];

    const message = nextUp
      ? `Every model is unavailable right now. The first one comes back at ${new Date(nextUp).toLocaleString()}.`
      : "Every model is unavailable right now.";

    await supabase
      .from("filtration_campaigns")
      .update({ status: "failed", last_error: message })
      .eq("id", campaign.id);

    return NextResponse.json({ error: message, retryAt: nextUp ?? null }, { status: 503 });
  }

  const failures: string[] = [];

  for (const model of available) {
    try {
      const result = await callModel(apiKey, model.model_id, messages, origin);

      const { data: lead } = item.lead_id
        ? await supabase
            .from("leads")
            .select("id, values")
            .eq("id", item.lead_id)
            .maybeSingle()
        : { data: null };

      if (lead && campaign.output_column_id) {
        const values = {
          ...((lead.values as Record<string, string> | null) ?? {}),
          [campaign.output_column_id]: result,
        };
        const { error: writeError } = await supabase
          .from("leads")
          .update({ values })
          .eq("id", lead.id);

        if (writeError) {
          failures.push(`${model.model_id}: could not save the result (${writeError.message})`);
          continue;
        }
      }

      await supabase
        .from("filtration_items")
        .update({ status: "done", result, model: model.model_id, error: null })
        .eq("id", item.id);

      const processed = campaign.processed + 1;
      const finished = processed + campaign.failed >= campaign.total;

      await supabase
        .from("filtration_campaigns")
        .update({
          processed,
          status: finished ? "done" : "running",
          last_error: null,
        })
        .eq("id", campaign.id);

      return NextResponse.json({
        result,
        model: model.model_id,
        processed,
        finished,
      });
    } catch (caught) {
      const status = caught instanceof ModelFailure ? caught.status : 0;
      const message =
        caught instanceof Error ? caught.message : "The model call failed.";
      failures.push(`${model.model_id}: ${message}`);

      if (classifyAiFailure(status, message) === "unavailable") {
        await supabase
          .from("ai_models")
          .update({ unavailable_until: resetAt, last_error: message.slice(0, 500) })
          .eq("id", model.id);
      }
    }
  }

  const summary = failures.join(" · ").slice(0, 800);

  await supabase
    .from("filtration_items")
    .update({ status: "failed", error: summary })
    .eq("id", item.id);

  await supabase
    .from("filtration_campaigns")
    .update({ status: "failed", last_error: summary })
    .eq("id", campaign.id);

  return NextResponse.json(
    { error: `Every model failed. ${summary}` },
    { status: 502 },
  );
}