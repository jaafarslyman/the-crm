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

/** Keys an n8n stream frame can carry; anything else means it is a lead row. */
const FRAME_KEYS = new Set([
  "type",
  "content",
  "data",
  "message",
  "metadata",
  "error",
]);

/**
 * The frame type of an n8n structured-stream chunk (`begin`, `item`, `end`,
 * `error`, ...), or null when the object is a real lead result. AI token
 * chunks stream strings, so their content is ignored by the collector.
 */
const FRAME_TYPES = new Set([
  "begin",
  "item",
  "chunk",
  "end",
  "error",
  "log",
  "node",
  "tool",
]);

function streamFrameType(row: Row): string | null {
  if (typeof row.type !== "string") return null;
  const type = row.type.toLowerCase();
  if (!FRAME_TYPES.has(type)) return null;
  const keys = Object.keys(row).filter((key) => row[key] !== undefined);
  if (!keys.length) return null;
  if (!keys.every((key) => FRAME_KEYS.has(key))) return null;
  return type;
}

function looksLikeLeadArray(value: unknown): value is Row[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((entry) => isRow(entry) || isRow((entry as { json?: unknown })?.json))
  );
}

/**
 * Collect the individual lead-result rows out of one JSON document n8n sent:
 * a bare array of leads, a single lead object, an array wrapped in a key
 * (`{ leads: [...] }`), or n8n's `{ json: {...} }` item envelope.
 * Both "one lead at a time" (single object) and "all leads at once" (array)
 * are handled, including the case where all leads sit inside a `leads` array.
 */
export function normalizeRows(payload: unknown): Row[] {
  const collected: Row[] = [];

  function collect(value: unknown, depth: number) {
    if (depth > 8 || value == null) return;

    if (Array.isArray(value)) {
      for (const entry of value) collect(entry, depth + 1);
      return;
    }

    if (!isRow(value)) return;

    const flat = flatten(value);
    const keys = Object.keys(flat);
    if (!keys.length) return;

    // n8n's streaming responses are frames, not leads:
    // {"type":"begin","metadata":{...}}, {"type":"item","content":{...}},
    // {"type":"end",...}. Unwrap an item's content and ignore the rest so a
    // frame is never mistaken for a lead's answer.
    const frame = streamFrameType(flat);
    if (frame) {
      if (frame === "item" || frame === "chunk") {
        const content = flat.content ?? flat.data;
        if (content != null) collect(content, depth + 1);
      }
      return;
    }

    // Does this row merely wrap the real list of leads?
    for (const key of LEAD_ARRAY_KEYS) {
      if (looksLikeLeadArray(flat[key])) {
        collect(flat[key], depth + 1);
        return;
      }
    }

    // A wrapper with no recognisable key: if its only value is an array of
    // rows (and it carries no lead identifier), expand that array instead of
    // storing it as a report of a single lead.
    if (!rowLeadId(flat)) {
      const arrays = Object.values(flat).filter(looksLikeLeadArray);
      if (arrays.length === 1) {
        collect(arrays[0], depth + 1);
        return;
      }
    }

    collected.push(flat);
  }

  collect(payload, 0);

  // De-duplicate identical rows that can appear when a response is scanned
  // twice or n8n double-wraps an item.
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

/** True when the character can begin a JSON value we care about. */
function isJsonStart(char: string) {
  return char === "{" || char === "[";
}

/**
 * Split an incoming body into complete JSON documents.
 *
 * n8n can answer in several ways: one array with every lead, one object per
 * lead (newline delimited, or several objects written back to back onto the
 * same stream), a `data:`-prefixed Server-Sent-Events stream, or a normally
 * formatted JSON document. This scanner walks the text, tracks string escapes
 * and nesting, and returns every complete top-level document together with the
 * leftover text of a document that is still incomplete.
 */
export function scanJsonDocuments(input: string): {
  docs: unknown[];
  rest: string;
} {
  const docs: unknown[] = [];
  let index = 0;
  const length = input.length;

  while (index < length) {
    const char = input[index];

    // Whitespace, separators and SSE framing between documents.
    if (
      char === " " ||
      char === "\n" ||
      char === "\r" ||
      char === "\t" ||
      char === ","
    ) {
      index += 1;
      continue;
    }

    if (input.startsWith("data:", index)) {
      index += 5;
      continue;
    }

    if (input.startsWith("event:", index) || input.startsWith("id:", index)) {
      const newline = input.indexOf("\n", index);
      if (newline === -1) return { docs, rest: "" };
      index = newline + 1;
      continue;
    }

    if (!isJsonStart(char)) {
      // Unrecognised framing/characters: skip and keep scanning.
      index += 1;
      continue;
    }

    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = index;

    for (; end < length; end += 1) {
      const current = input[end];

      if (inString) {
        if (escaped) escaped = false;
        else if (current === "\\") escaped = true;
        else if (current === '"') inString = false;
        continue;
      }

      if (current === '"') {
        inString = true;
        continue;
      }

      if (current === "{" || current === "[") depth += 1;
      else if (current === "}" || current === "]") {
        depth -= 1;
        if (depth === 0) {
          end += 1;
          break;
        }
      }
    }

    if (depth !== 0) {
      // The last document is still arriving; keep it for the next chunk.
      return { docs, rest: input.slice(index) };
    }

    const raw = input.slice(index, end);
    try {
      docs.push(JSON.parse(raw));
    } catch {
      // Not valid JSON (a stray brace in prose); ignore it.
    }
    index = end;
  }

  return { docs, rest: "" };
}

/** Parse a whole response body into lead rows (kept for callers/tests). */
export function parseResponseText(text: string): Row[] {
  const { docs } = scanJsonDocuments(text);
  const rows: Row[] = [];
  for (const doc of docs) rows.push(...normalizeRows(doc));
  return rows;
}

/**
 * Read an n8n response as it arrives and hand each JSON document to
 * `onDocument` as soon as it is complete. This is what lets the app accept
 * answers one lead at a time: every returned lead is applied immediately
 * instead of only the first one being read.
 */
export async function readResponseDocuments(
  response: Response,
  onDocument: (document: unknown) => Promise<void> | void,
): Promise<void> {
  const body = response.body;

  if (!body) {
    const { docs } = scanJsonDocuments(await response.text());
    for (const doc of docs) await onDocument(doc);
    return;
  }

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  // Guard against an unbounded body: a lead's JSON is tiny.
  const MAX_BUFFER = 8_000_000;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    const { docs, rest } = scanJsonDocuments(buffer);
    buffer = rest;
    for (const doc of docs) await onDocument(doc);

    if (buffer.length > MAX_BUFFER) {
      await reader.cancel().catch(() => undefined);
      break;
    }
  }

  buffer += decoder.decode();
  const { docs } = scanJsonDocuments(buffer);
  for (const doc of docs) await onDocument(doc);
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
  for (const [, value] of extra) {
    const text = asText(value);
    if (text) return text;
  }

  return null;
}
