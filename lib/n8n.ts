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
 * n8n wraps each item it returns in a `{ json: {...} }` envelope (and sometimes
 * adds `pairedItem`). Flatten that envelope so lead_id / result live at the top
 * level, where the rest of the code expects them.
 */
function flatten(row: Row): Row {
  if (isRow(row.json)) {
    return { ...(row.json as Row), ...row };
  }
  return row;
}

/**
 * n8n answers with one item per lead, but the shape depends on the workflow's
 * last node: a bare array, a single object, an array wrapped in a key, or
 * n8n's `{ json: {...} }` item envelope.
 */
export function normalizeRows(payload: unknown): Row[] {
  let rows: Row[] = [];

  if (Array.isArray(payload)) {
    rows = payload.filter(isRow);
  } else if (isRow(payload)) {
    for (const key of ["leads", "data", "results", "items", "rows", "output"]) {
      const value = payload[key];
      if (Array.isArray(value)) {
        rows = value.filter(isRow);
        break;
      }
      if (isRow(value)) {
        rows = [value];
        break;
      }
    }
    if (!rows.length) rows = [payload];
  }

  return rows.map(flatten);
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
  const flat = flatten(row);
  const preferred = [outputName, "result", "answer", "output", "value", "text"];

  for (const key of preferred) {
    if (!key) continue;
    const direct = asText(flat[key]);
    if (direct) return direct;

    const match = Object.keys(flat).find(
      (candidate) => candidate.toLowerCase() === key.toLowerCase(),
    );
    if (match) {
      const found = asText(flat[match]);
      if (found) return found;
    }
  }

  const extra = Object.entries(flat).filter(
    ([key]) =>
      !sentLabels.has(key) &&
      !/^(lead|row)?_?id$/i.test(key) &&
      key.toLowerCase() !== "id" &&
      key.toLowerCase() !== "json" &&
      key.toLowerCase() !== "paireditem",
  );

  if (extra.length === 1) return asText(extra[0][1]);

  // Fall back to the first plausible text field that is not a sent label or id.
  for (const [key, value] of extra) {
    const text = asText(value);
    if (text) return text;
  }

  return null;
}

/** The identifier the app sends so an answer can be mapped back to its lead. */
export function rowLeadId(row: Row): string {
  const flat = flatten(row as Row);
  const value =
    flat.lead_id ??
    flat.leadId ??
    flat.leadID ??
    flat.lead_id_string ??
    flat.id;
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  return "";
}
