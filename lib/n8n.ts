/**
 * The filtration work happens inside n8n now: the app posts the leads, the
 * prompt and the output instruction to this webhook and reads the answers back.
 * Server-only — the URL never reaches the browser.
 */

export const N8N_WEBHOOK_URL =
  process.env.N8N_WEBHOOK_URL?.trim() ||
  "https://thetestinstancenumber1.app.n8n.cloud/webhook-test/8e657848-1010-4c0f-aac1-74d379cf69e2";

type Row = Record<string, unknown>;

function isRow(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * n8n answers with one item per lead, but the shape depends on the workflow's
 * last node: a bare array, a single object, or an array wrapped in a key.
 */
export function normalizeRows(payload: unknown): Row[] {
  if (Array.isArray(payload)) return payload.filter(isRow);
  if (!isRow(payload)) return [];

  for (const key of ["leads", "data", "results", "items", "rows", "output"]) {
    const value = payload[key];
    if (Array.isArray(value)) return value.filter(isRow);
    if (isRow(value)) return [value];
  }

  return [payload];
}

function asText(value: unknown) {
  if (typeof value === "string") return value.trim() ? value.trim() : null;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

/**
 * Reads the answer out of one returned row: the output header first, then the
 * usual names, then — when the workflow added exactly one field — that field.
 */
export function extractResult(
  row: Row,
  outputName: string,
  sentLabels: Set<string>,
): string | null {
  const preferred = [outputName, "result", "answer", "output", "value", "text"];

  for (const key of preferred) {
    if (!key) continue;
    const direct = asText(row[key]);
    if (direct) return direct;

    const match = Object.keys(row).find(
      (candidate) => candidate.toLowerCase() === key.toLowerCase(),
    );
    if (match) {
      const found = asText(row[match]);
      if (found) return found;
    }
  }

  const extra = Object.entries(row).filter(
    ([key]) =>
      !sentLabels.has(key) &&
      !/^(lead|row)?_?id$/i.test(key) &&
      key.toLowerCase() !== "id",
  );

  if (extra.length === 1) return asText(extra[0][1]);

  return null;
}

/** The identifier the app sends so an answer can be mapped back to its lead. */
export function rowLeadId(row: Row): string {
  const value = row.lead_id ?? row.leadId ?? row.leadID ?? row.leadIdString;
  return typeof value === "string" ? value.trim() : "";
}
