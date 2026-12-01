/**
 * Shared pieces of the OpenRouter integration. Imported by the browser (the
 * configuration dialog) and by the server routes (the model chain), so it must
 * stay free of Node-only or browser-only APIs.
 */

export const OPENROUTER_CHAT_URL =
  "https://openrouter.ai/api/v1/chat/completions";
export const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";

/** Shown in the model picker until the live list arrives (or if it fails). */
export const FALLBACK_FREE_MODELS: { id: string; name: string }[] = [
  { id: "meta-llama/llama-3.3-70b-instruct:free", name: "Llama 3.3 70B Instruct" },
  { id: "google/gemini-2.0-flash-exp:free", name: "Gemini 2.0 Flash Exp" },
  { id: "deepseek/deepseek-r1:free", name: "DeepSeek R1" },
  { id: "deepseek/deepseek-chat-v3-0324:free", name: "DeepSeek Chat v3" },
  { id: "qwen/qwen-2.5-72b-instruct:free", name: "Qwen 2.5 72B Instruct" },
  { id: "mistralai/mistral-small-3.2-24b-instruct:free", name: "Mistral Small 3.2 24B" },
  { id: "microsoft/phi-4-reasoning:free", name: "Phi 4 Reasoning" },
  { id: "moonshotai/kimi-k2:free", name: "Kimi K2" },
];

export type AiFailureKind = "unavailable" | "transient";

/**
 * Decides what a failed model call means for the model itself.
 *
 * A context overflow, an exhausted token budget or a reached limit says the
 * model cannot do more work today, so it is parked until the next midnight.
 * Connection problems, a 403 and server-side errors say nothing about the
 * model, so it stays available and the next fallback simply takes over.
 */
export function classifyAiFailure(
  status: number,
  message: string,
): AiFailureKind {
  // No status at all: the request never reached the provider (offline, DNS,
  // proxy, timeout).
  if (!status) return "transient";

  // Credentials and permissions.
  if (status === 401 || status === 403) return "transient";
  // The provider itself broke; the model will probably answer later.
  if (status >= 500) return "transient";

  // Out of credits or rate limited.
  if (status === 402 || status === 429) return "unavailable";

  if (
    /context|token|limit|quota|credit|balance|capacity|overload|exhaust|too many requests/i.test(
      message,
    )
  ) {
    return "unavailable";
  }

  return "transient";
}

/** Next midnight on the clock of the machine that calls this. */
export function nextMidnightIso(now: Date = new Date()) {
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  return next.toISOString();
}

export function formatResetAt(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** True while a model is parked after running out of context or tokens. */
export function isModelParked(
  unavailableUntil: string | null | undefined,
  now: number = Date.now(),
) {
  if (!unavailableUntil) return false;
  const until = new Date(unavailableUntil).getTime();
  return !Number.isNaN(until) && until > now;
}

export function modelLabel(modelId: string) {
  const base = modelId.replace(/:free$/, "");
  const name = base.split("/").pop() ?? base;
  return name.replace(/[-_]/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}