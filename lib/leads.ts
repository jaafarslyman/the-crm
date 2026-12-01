export type ColumnType = "text" | "checkbox";

export type LeadColumn = {
  id: string;
  name: string;
  is_required: boolean;
  position: number;
  type: ColumnType;
};

export type Lead = {
  id: string;
  values: Record<string, string>;
  position: number;
};

export type LeadDraft = Record<string, string>;

/**
 * Identifies one file's import. `key` stays the same for the same file, and
 * `rowOffset` is the row the batch starts at, so an interrupted upload resumes
 * where it stopped and reuses the ids it already wrote.
 */
export type ImportIdentity = { key: string; rowOffset: number };

export const NEW_HEADER_PREFIX = "new:";

export function newHeaderKey(name: string) {
  return `${NEW_HEADER_PREFIX}${name.trim()}`;
}

export function isNewHeaderKey(key: string) {
  return key.startsWith(NEW_HEADER_PREFIX);
}

export function newHeaderName(key: string) {
  return key.slice(NEW_HEADER_PREFIX.length);
}

export const ROW_CELL_PREFIX = "cell:";

/**
 * A cell of a lead imported before the table had a single header. It has no
 * column to belong to yet, so it is kept by the position it had in the file.
 */
export function rowCellKey(index: number) {
  return `${ROW_CELL_PREFIX}${index}`;
}

export function isRowCellKey(key: string) {
  return key.startsWith(ROW_CELL_PREFIX);
}

export function normalizeHeader(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Maps a CSV header to one of the table's columns. Exact (punctuation and
 * case insensitive) matches win; otherwise a single column that contains the
 * header, or is contained by it, is used. Anything ambiguous is left unmapped
 * so the import can offer to add it as a new header instead of losing it.
 */
export function matchColumn(columns: LeadColumn[], header: string) {
  const key = normalizeHeader(header);
  if (!key) return undefined;

  const exact = columns.find((column) => normalizeHeader(column.name) === key);
  if (exact) return exact;

  const loose = columns.filter((column) => {
    const candidate = normalizeHeader(column.name);
    if (!candidate) return false;
    return candidate.includes(key) || key.includes(candidate);
  });

  return loose.length === 1 ? loose[0] : undefined;
}

const TRUE_VALUES = new Set(["true", "yes", "y", "1", "x", "✓", "checked", "on"]);
const FALSE_VALUES = new Set(["false", "no", "n", "0", "off", "unchecked", "-"]);

export function checkboxCellValue(raw: string) {
  const value = raw.trim().toLowerCase();
  if (!value) return "";
  if (FALSE_VALUES.has(value)) return "false";
  return TRUE_VALUES.has(value) ? "true" : "true";
}

export function isChecked(value: string | undefined) {
  return value?.trim() === "true";
}

/**
 * Cell values are keyed by column id. Data written by an earlier import can
 * still hold header names (`LinkedIn Profile URL`) or `new:` keys instead, and
 * those cells render empty. Re-attaching them to their column by name makes
 * the values visible again instead of showing a dash.
 */
export function healValues(
  values: Record<string, string>,
  columns: LeadColumn[],
) {
  const ids = new Set(columns.map((column) => column.id));
  const stray = Object.keys(values).filter((key) => !ids.has(key));
  if (!stray.length) return values;

  const byName = new Map<string, LeadColumn>();
  const duplicated = new Set<string>();
  for (const column of columns) {
    const name = normalizeHeader(column.name);
    if (!name) continue;
    if (byName.has(name)) duplicated.add(name);
    else byName.set(name, column);
  }
  duplicated.forEach((name) => byName.delete(name));

  // Cells saved without headers are positional: the first header added takes
  // the first cell, so the values reappear once the table has columns.
  const ordered = [...columns].sort((a, b) => a.position - b.position);

  const next: Record<string, string> = { ...values };
  for (const key of stray) {
    const column = isRowCellKey(key)
      ? ordered[Number(key.slice(ROW_CELL_PREFIX.length))]
      : byName.get(
          normalizeHeader(isNewHeaderKey(key) ? newHeaderName(key) : key),
        );
    if (!column) continue;
    const value = values[key];
    delete next[key];
    // A real value under the column id always wins over a stray one.
    if (!next[column.id]?.trim()) next[column.id] = value;
  }

  return next;
}

export function missingRequiredColumns(
  columns: LeadColumn[],
  values: LeadDraft,
) {
  return columns.filter((column) => {
    if (!column.is_required) return false;
    const value = values[column.id]?.trim() ?? "";
    return column.type === "checkbox" ? value !== "true" : !value;
  });
}

export function leadTitle(lead: Lead, columns: LeadColumn[]) {
  const first = columns.find((column) => lead.values[column.id]?.trim());
  return first ? lead.values[first.id].trim() : "this lead";
}

export function isHttpUrl(value: string) {
  return /^(https?:\/\/|www\.)\S+$/i.test(value.trim());
}

export function hrefOf(value: string) {
  const trimmed = value.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export function cellToCsv(column: LeadColumn, value: string | undefined) {
  if (column.type === "checkbox") {
    if (isChecked(value)) return "true";
    if (value?.trim() === "false") return "false";
    return "";
  }
  return value ?? "";
}