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
 * level, where the rest of the code expects them. Also drop n8n bookkeeping
 * keys that would otherwise confuse matching.
 */
function flatten(row: Row): Row {
  const base: Row = isRow(row.json) ? { ...(row.json as Row) } : {};
  const merged: Row = { ...base, ...row };
  // Remove n8n envelope/bookkeeping keys from the merged result.
  for (const key of ["json", "pairedItem", "paired_item", "binary"]) {
    delete merged[key];
  }
  return merged;
}

const LEAD_ARRAY_KEYS = [
  "leads",
  "data",
  "results",
  "items",
  "rows",
  "records",
  "output",
  "response",
];

function looksLikeLeadArray(value: unknown): value is Row[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((entry) => isRow(entry) || isRow((entry as { json?: unknown })?.json))
  );
}

/**
 * Recursively collect the individual lead-result rows out of whatever shape n8n
 * sends back: a bare array, a single object, an array wrapped in a key, a
 * `{ leads: [...] }` wrapper, or n8n's `{ json: {...} }` item envelope.
 * Both "one lead at a time" (single object) and "all leads at once" (array)
 * are handled, including the case where all leads sit inside a `leads` array.
 */
export function normalizeRows(payload: unknown): Row[] {
  const collected: Row[] = [];

  function collect(value: unknown, depth: number) {
    if (depth > 6 || value == null) return;

    if (Array.isArray(value)) {
      for (const entry of value) {
        // An entry that carries a leads-like array is a wrapper, not a lead.
        if (isRow(entry)) {
          const flat = flatten(entry);
          let expanded = false;
          for (const key of LEAD_ARRAY_KEYS) {
            if (looksLikeLeadArray(flat[key])) {
              collect(flat[key], depth + 1);
              expanded = true;
              break;
            }
          }
          if (!expanded) collected.push(flat);
        } else if (Array.isArray(entry)) {
          collect(entry, depth + 1);
        } else if (entry != null) {
          // Primitive or envelope-only: skip.
        }
      }
      return;
    }

    if (isRow(value)) {
      const flat = flatten(value);
      for (const key of LEAD_ARRAY_KEYS) {
        if (looksLikeLeadArray(flat[key])) {
          collect(flat[key], depth + 1);
          return;
        }
      }
      collected.push(flat);
    }
  }

  collect(payload, 0);

  // De-duplicate identical rows that can appear when n8n double-wraps.
  const seen = new Set<string>();
  const unique: Row[] = [];
  for (const row of collected) {
    const key = JSON.stringify(row);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(row);
  }
  return unique;
}

/**
 * Parse an n8n response body into rows. Handles plain JSON, a single object,
 * and newline-delimited JSON (one row per line).
 */
export function parseResponseText(text: string): Row[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  // Try whole-body JSON first.
  try {
    const parsed = JSON.parse(trimmed);
    const rows = normalizeRows(parsed);
    if (rows.length) return rows;
  } catch {
    // Fall through to line-by-line parsing.
  }

  // Newline-delimited JSON.
  const rows: Row[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const piece = line.trim();
    if (!piece) continue;
    try {
      const parsed = JSON.parse(piece);
      rows.push(...normalizeRows(parsed));
    } catch {
      // Ignore unparseable lines.
    }
  }
  if (rows.length) return rows;

  // Last resort: comma/brace recovery is not attempted; return empty.
  return [];
}

function asText(value: unknown) {
  if (typeof value === "string") return value.trim() ? value.trim() : null;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

const ID_KEYS = [
  "lead_id",
  "leadId",
  "leadID",
  "lead_id_string",
  "id",
  "handle",
  "row_id",
  "rowId",
  "row",
  "key",
  "uuid",
  "lead",
  "_id",
];

/**
 * The identifier the app sends so an answer can be mapped back to its lead.
 * Checks every common spelling n8n / the workflow might echo back.
 */
export function rowLeadId(row: Row): string {
  const flat = flatten(row);
  for (const key of ID_KEYS) {
    // Direct (case-insensitive) lookup.
    if (flat[key] != null) {
      const text = asText(flat[key]);
      if (text) return text;
    }
    const match = Object.keys(flat).find(
      (candidate) => candidate.toLowerCase() === key.toLowerCase(),
    );
    if (match) {
      const text = asText(flat[match]);
      if (text) return text;
    }
  }
  return "";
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

  const extra = Object.entries(flat).filter(([key]) => {
    const lower = key.toLowerCase();
    if (sentLabels.has(key)) return false;
    if (ID_KEYS.some((idKey) => idKey.toLowerCase() === lower)) return false;
    if (lower === "json" || lower === "paireditem" || lower === "paired_item")
      return false;
    return true;
  });

  if (extra.length === 1) {
    const text = asText(extra[0][1]);
    if (text) return text;
  }

  // Fall back to the first plausible text field that is not a sent label or id.
  for (const [key, value] of extra) {
    const text = asText(value);
    if (text) return text;
  }

  return null;
}
