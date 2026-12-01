"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { addLeadsToGroup } from "@/lib/groups";
import { downloadCsv } from "@/lib/csv";
import {
  cellToCsv,
  healValues,
  isNewHeaderKey,
  newHeaderName,
  normalizeHeader,
  type ColumnType,
  type ImportIdentity,
  type Lead,
  type LeadColumn,
  type LeadDraft,
} from "@/lib/leads";

/** PostgREST caps responses at 1000 rows, so the table reads one page at a time. */
export const PAGE_SIZE = 1000;

const COLUMN_SELECT = "id, name, is_required, position, type";
const COLUMN_SELECT_LEGACY = "id, name, is_required, position";

const MIGRATION_ERROR =
  "Checkbox columns need a database update: run supabase/checkbox-columns.sql in the Supabase SQL editor, then try again.";

type ColumnRow = {
  id: string;
  name: string;
  is_required: boolean;
  position: number;
  type?: string | null;
};

type LeadRow = {
  id: string;
  values: Record<string, string> | null;
  position: number;
};

type Client = ReturnType<typeof getSupabaseBrowserClient>;

function toColumn(row: ColumnRow): LeadColumn {
  return {
    id: row.id,
    name: row.name,
    is_required: row.is_required,
    position: row.position,
    type: row.type === "checkbox" ? "checkbox" : "text",
  };
}

function toLead(row: LeadRow): Lead {
  return {
    id: row.id,
    values: row.values ?? {},
    position: row.position,
  };
}

export function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong.";
}

async function fetchColumns(supabase: Client) {
  const result = await supabase
    .from("lead_columns")
    .select(COLUMN_SELECT)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });

  if (!result.error) {
    return { rows: ((result.data ?? []) as ColumnRow[]).map(toColumn), error: null };
  }

  // The `type` column arrives with the checkbox migration. Until it is run the
  // rest of the app keeps working with text columns only.
  if (!/type/i.test(result.error.message)) {
    return { rows: [] as LeadColumn[], error: result.error };
  }

  const legacy = await supabase
    .from("lead_columns")
    .select(COLUMN_SELECT_LEGACY)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });

  if (legacy.error) return { rows: [] as LeadColumn[], error: legacy.error };
  return {
    rows: ((legacy.data ?? []) as ColumnRow[]).map(toColumn),
    error: null,
  };
}

type LeadPage = { rows: LeadRow[]; count: number; error: string | null };

/**
 * One page of the table. Inside a group the rows come from the membership
 * join, so paging and the total count only ever describe that group.
 */
async function fetchLeadPage(
  supabase: Client,
  groupId: string | null | undefined,
  from: number,
): Promise<LeadPage> {
  const range = from + PAGE_SIZE - 1;

  if (groupId) {
    const { data, error, count } = await supabase
      .from("leads")
      .select("id, values, position, lead_group_members!inner(group_id)", {
        count: "exact",
      })
      .eq("lead_group_members.group_id", groupId)
      .order("position", { ascending: true })
      .order("created_at", { ascending: true })
      .range(from, range);

    if (error) return { rows: [], count: 0, error: error.message };
    return {
      rows: (data ?? []) as unknown as LeadRow[],
      count: count ?? 0,
      error: null,
    };
  }

  const { data, error, count } = await supabase
    .from("leads")
    .select("id, values, position", { count: "exact" })
    .order("position", { ascending: true })
    .order("created_at", { ascending: true })
    .range(from, range);

  if (error) return { rows: [], count: 0, error: error.message };
  return {
    rows: (data ?? []) as LeadRow[],
    count: count ?? 0,
    error: null,
  };
}

async function insertColumn(
  supabase: Client,
  payload: {
    name: string;
    is_required: boolean;
    position: number;
    type: ColumnType;
  },
): Promise<LeadColumn> {
  const attempt = await supabase
    .from("lead_columns")
    .insert(payload)
    .select(COLUMN_SELECT)
    .single();

  if (!attempt.error) return toColumn(attempt.data as ColumnRow);

  if (!/type/i.test(attempt.error.message)) {
    throw new Error(attempt.error.message);
  }

  // Before the migration a checkbox header would silently become text.
  if (payload.type === "checkbox") throw new Error(MIGRATION_ERROR);

  const fallback = await supabase
    .from("lead_columns")
    .insert({
      name: payload.name,
      is_required: payload.is_required,
      position: payload.position,
    })
    .select(COLUMN_SELECT_LEGACY)
    .single();

  if (fallback.error) throw new Error(fallback.error.message);
  return toColumn(fallback.data as ColumnRow);
}

/** Rows removed per read-then-delete cycle when clearing the whole table. */
const DELETE_BATCH = 500;
/** Ids per DELETE request, small enough to stay inside PostgREST's URL limit. */
const DELETE_CHUNK = 100;

/** Rows sent per INSERT request while importing a CSV. */
const IMPORT_CHUNK = 250;
/** A dropped request is never retried with fewer rows than this. */
const MIN_IMPORT_CHUNK = 20;
/** Attempts on one row batch before the batch is split in half. */
const IMPORT_ATTEMPTS = 4;

type LeadInsert = { id: string; values: LeadDraft; position: number };

/**
 * A request the browser never got an answer to (offline, dropped Wi-Fi, a
 * proxy cutting the connection). supabase-js reports these as
 * "TypeError: Failed to fetch" and does not retry writes itself.
 */
class NetworkFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NetworkFailure";
  }
}

function isNetworkFailure(message: string) {
  return /failed to fetch|network\s*error|load failed|fetch failed|connection (reset|closed|refused|error)|networkconnectionlost|timed out/i.test(
    message,
  );
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/** `crypto.randomUUID` needs a secure context; this fallback does not. */
function newRowId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const value = Math.floor(Math.random() * 16);
    return (char === "x" ? value : (value & 0x3) | 0x8).toString(16);
  });
}

/** Formats 16 bytes as a version-4 shaped UUID, which Postgres accepts. */
function formatUuid(bytes: Uint8Array) {
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(
    17,
    20,
  )}-${hex.slice(20, 32)}`;
}

/**
 * The id of one row of one file. It only depends on the file and the row, so
 * an upload that is retried or resumed writes the same ids again: the upsert
 * then skips rows that are already saved instead of duplicating them.
 */
async function rowIdFor(seed: string, index: number) {
  const input = new TextEncoder().encode(`${seed}#${index}`);
  const subtle = typeof crypto !== "undefined" ? crypto.subtle : undefined;

  if (subtle?.digest) {
    try {
      const digest = await subtle.digest("SHA-256", input);
      return formatUuid(new Uint8Array(digest).slice(0, 16));
    } catch {
      // Fall through to the hash below when WebCrypto is unavailable.
    }
  }

  let hash = 2166136261;
  for (const byte of input) {
    hash ^= byte;
    hash = Math.imul(hash, 16777619);
  }

  const bytes = new Uint8Array(16);
  let state = hash >>> 0 || 1;
  for (let index2 = 0; index2 < 16; index2 += 1) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    bytes[index2] = state & 0xff;
  }

  return formatUuid(bytes);
}

function importFailure(
  caught: unknown,
  inserted: number,
  total: number,
) {
  const saved = `${inserted.toLocaleString()} of ${total.toLocaleString()} rows were saved.`;

  if (caught instanceof NetworkFailure) {
    return new Error(
      `The browser could not reach Supabase while importing. ${saved} Check your connection (a VPN, proxy or ad-blocker can also cause this), then import the rest of the file.`,
    );
  }

  const message =
    caught instanceof Error ? caught.message : "Could not import the leads.";
  return new Error(inserted > 0 ? `${message} ${saved}` : message);
}

/**
 * Inserts one batch, retrying a dropped connection. Every row carries an id
 * generated here, so a retry can never duplicate a row whose insert quietly
 * reached the database. A row that already exists keeps its values and gains
 * the cells it was missing.
 */
async function insertLeadChunk(supabase: Client, rows: LeadInsert[]) {
  for (let attempt = 1; attempt <= IMPORT_ATTEMPTS; attempt += 1) {
    const { error } = await supabase
      .from("leads")
      .upsert(rows, { onConflict: "id" });

    if (!error) return;
    if (!isNetworkFailure(error.message)) throw new Error(error.message);
    if (attempt === IMPORT_ATTEMPTS) throw new NetworkFailure(error.message);

    await sleep(300 * 2 ** (attempt - 1));
  }
}

/**
 * A DELETE that matches no rows comes back as a 204 with no error, which is
 * exactly what a missing delete policy looks like: RLS filters the rows out
 * instead of refusing the request. Comparing the rows PostgREST reports as
 * deleted with the ids we asked for turns that silent no-op into an error, so
 * the table can no longer drop rows the database kept.
 */
function rowsNotDeleted(requested: number, deleted: number) {
  return new Error(
    `Supabase deleted ${deleted.toLocaleString()} of ${requested.toLocaleString()} ${
      requested === 1 ? "row" : "rows"
    }. The signed-in user is not allowed to delete these leads, so they are still in the database. Run supabase/delete-leads.sql in the Supabase SQL editor, then try again.`,
  );
}

/** Deletes the given ids and fails unless the database really removed them. */
async function deleteLeadRows(supabase: Client, ids: string[]) {
  let deleted = 0;

  for (let start = 0; start < ids.length; start += DELETE_CHUNK) {
    const chunk = ids.slice(start, start + DELETE_CHUNK);
    const { data, error } = await supabase
      .from("leads")
      .delete()
      .in("id", chunk)
      .select("id");

    if (error) throw new Error(error.message);
    deleted += (data ?? []).length;
  }

  if (deleted < ids.length) throw rowsNotDeleted(ids.length, deleted);
  return deleted;
}

async function nextLeadPosition(supabase: Client) {
  const { data, error } = await supabase
    .from("leads")
    .select("position")
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data ? Number((data as { position: number }).position) + 1 : 0;
}

/** Rows read at most while looking for leads that are already saved. */
const IMPORT_INDEX_LIMIT = 50_000;

type IndexedLead = {
  id: string;
  position: number;
  values: Record<string, string>;
};

function cellKey(values: LeadDraft, columnId: string) {
  return (values[columnId] ?? "").trim().toLowerCase();
}

/**
 * The file column that identifies a lead (the email, when there is one): it
 * holds a value for every row and no value twice, so two leads in the file can
 * never be mistaken for each other. Without such a column a re-upload can only
 * rely on the ids it generates.
 */
function pickKeyColumn(drafts: LeadDraft[], columns: LeadColumn[]) {
  const usable = columns.filter((column) => column.type === "text");
  const ordered = [
    ...usable.filter((column) => /e-?mail/i.test(column.name)),
    ...usable.filter((column) => !/e-?mail/i.test(column.name)),
  ];

  for (const column of ordered) {
    const seen = new Set<string>();
    let complete = true;
    for (const draft of drafts) {
      const key = cellKey(draft, column.id);
      if (!key || seen.has(key)) {
        complete = false;
        break;
      }
      seen.add(key);
    }
    if (complete) return column;
  }

  return undefined;
}

/** Leads already in the table, by the value of the column that identifies them. */
async function loadLeadIndex(
  supabase: Client,
  columnId: string,
  columns: LeadColumn[],
) {
  const index = new Map<string, IndexedLead>();
  const ambiguous = new Set<string>();

  for (let from = 0; from < IMPORT_INDEX_LIMIT; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("leads")
      .select("id, values, position")
      .order("position", { ascending: true })
      .order("created_at", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) throw new Error(error.message);

    const batch = (data ?? []) as LeadRow[];
    for (const row of batch) {
      const values = healValues(row.values ?? {}, columns);
      const key = cellKey(values, columnId);
      if (!key) continue;

      // Two saved leads with the same email: neither can be picked safely.
      if (index.has(key)) {
        ambiguous.add(key);
        continue;
      }
      index.set(key, { id: row.id, position: row.position, values });
    }

    if (batch.length < PAGE_SIZE) break;
  }

  ambiguous.forEach((key) => index.delete(key));
  return index;
}

/**
 * Turns imported cells into rows to save. A lead that is already in the table
 * keeps its row: the file only fills in the cells that are still empty. That
 * way uploading a file again repairs missing values — a LinkedIn URL that an
 * earlier import dropped, for instance — instead of adding every lead twice,
 * and a cell the user edited by hand is never overwritten.
 */
async function buildPendingRows({
  supabase,
  rows,
  base,
  columns,
  identity,
}: {
  supabase: Client;
  rows: LeadDraft[];
  base: number;
  columns: LeadColumn[];
  identity?: ImportIdentity;
}) {
  const keyColumn = pickKeyColumn(rows, columns);
  const index = keyColumn
    ? await loadLeadIndex(supabase, keyColumn.id, columns)
    : new Map<string, IndexedLead>();

  const list: LeadInsert[] = [];
  let position = base;

  for (let index2 = 0; index2 < rows.length; index2 += 1) {
    const values = rows[index2];
    const key = keyColumn ? cellKey(values, keyColumn.id) : "";
    const match = key ? index.get(key) : undefined;

    if (match) {
      const merged: LeadDraft = { ...values };
      for (const [cell, text] of Object.entries(match.values)) {
        if (text.trim()) merged[cell] = text;
      }
      list.push({ id: match.id, values: merged, position: match.position });
      continue;
    }

    const id = identity
      ? await rowIdFor(identity.key, identity.rowOffset + index2)
      : newRowId();
    list.push({ id, values, position: position++ });
  }

  // Two rows of the file can point at the same saved lead; save it once.
  const seen = new Set<string>();
  return list.filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
}

export type ImportProgress = (done: number, total: number) => void;

export function useLeads(groupId?: string | null) {
  const supabase = useMemo(() => getSupabaseBrowserClient(), []);
  const [columns, setColumns] = useState<LeadColumn[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<{
    done: number;
    total: number;
  } | null>(null);

  const leadsRef = useRef<Lead[]>([]);
  const columnsRef = useRef<LeadColumn[]>([]);
  const pageRef = useRef(0);
  const requestRef = useRef(0);

  const loadPage = useCallback(
    async (target: number) => {
      const request = ++requestRef.current;
      setLoading(true);
      setError(null);

      const from = target * PAGE_SIZE;
      const [columnResult, leadResult] = await Promise.all([
        fetchColumns(supabase),
        fetchLeadPage(supabase, groupId, from),
      ]);

      if (request !== requestRef.current) return;

      if (columnResult.error || leadResult.error) {
        setError(
          columnResult.error?.message ??
            leadResult.error ??
            "Could not load your leads.",
        );
        setLoading(false);
        return;
      }

      const count = leadResult.count;
      const nextColumns = columnResult.rows;
      const rows = leadResult.rows.map((row) => {
        const lead = toLead(row);
        // Older imports could store a cell under the header name instead of
        // the column id; those values would otherwise render as a dash.
        return { ...lead, values: healValues(lead.values, nextColumns) };
      });

      // Deleting rows can leave the current page past the end.
      if (!rows.length && count > 0 && target > 0) {
        const lastPage = Math.max(0, Math.ceil(count / PAGE_SIZE) - 1);
        pageRef.current = lastPage;
        setPage(lastPage);
        void loadPage(lastPage);
        return;
      }

      setColumns(nextColumns);
      columnsRef.current = nextColumns;
      setLeads(rows);
      leadsRef.current = rows;
      setTotal(count);
      setLoading(false);
    },
    [supabase, groupId],
  );

  useEffect(() => {
    void loadPage(0);
  }, [loadPage]);

  const goToPage = useCallback(
    (target: number) => {
      const next = Math.max(0, target);
      pageRef.current = next;
      setPage(next);
      void loadPage(next);
    },
    [loadPage],
  );

  const reload = useCallback(() => {
    void loadPage(pageRef.current);
  }, [loadPage]);

  /** New rows go to the end of the table, but the table stays on page one. */
  const goToFirstPage = useCallback(async () => {
    pageRef.current = 0;
    setPage(0);
    await loadPage(0);
  }, [loadPage]);

  const addColumn = useCallback(
    async (name: string, isRequired: boolean, type: ColumnType = "text") => {
      const current = columnsRef.current;
      const position = current.length
        ? Math.max(...current.map((column) => column.position)) + 1
        : 0;

      const created = await insertColumn(supabase, {
        name: name.trim(),
        is_required: isRequired,
        position,
        type,
      });

      const next = [...current, created];
      setColumns(next);
      columnsRef.current = next;
      return created;
    },
    [supabase],
  );

  const updateColumn = useCallback(
    async (
      id: string,
      patch: { name?: string; is_required?: boolean; type?: ColumnType },
    ) => {
      const attempt = await supabase
        .from("lead_columns")
        .update(patch)
        .eq("id", id)
        .select(COLUMN_SELECT)
        .single();

      let updated = attempt.data as ColumnRow | null;

      if (attempt.error) {
        if (!/type/i.test(attempt.error.message)) {
          throw new Error(attempt.error.message);
        }
        if (patch.type !== undefined) throw new Error(MIGRATION_ERROR);
        const fallback = await supabase
          .from("lead_columns")
          .update({
            name: patch.name,
            is_required: patch.is_required,
          })
          .eq("id", id)
          .select(COLUMN_SELECT_LEGACY)
          .single();
        if (fallback.error) throw new Error(fallback.error.message);
        updated = fallback.data as ColumnRow;
      }

      if (!updated) throw new Error("Could not save the header.");
      const next = columnsRef.current.map((column) =>
        column.id === id ? toColumn(updated) : column,
      );
      setColumns(next);
      columnsRef.current = next;
    },
    [supabase],
  );

  const deleteColumns = useCallback(
    async (ids: string[]) => {
      if (!ids.length) return;

      for (const id of ids) {
        const { error: deleteError } = await supabase.rpc(
          "delete_lead_column",
          { p_column_id: id },
        );

        if (deleteError) throw new Error(deleteError.message);
      }

      const removed = new Set(ids);
      const nextColumns = columnsRef.current.filter(
        (column) => !removed.has(column.id),
      );
      setColumns(nextColumns);
      columnsRef.current = nextColumns;

      const nextLeads = leadsRef.current.map((lead) => {
        const present = Object.keys(lead.values).filter((key) =>
          removed.has(key),
        );
        if (!present.length) return lead;
        const values = { ...lead.values };
        present.forEach((key) => delete values[key]);
        return { ...lead, values };
      });
      setLeads(nextLeads);
      leadsRef.current = nextLeads;
    },
    [supabase],
  );

  const deleteColumn = useCallback(
    async (id: string) => {
      await deleteColumns([id]);
    },
    [deleteColumns],
  );

  const reorderColumns = useCallback(
    (next: LeadColumn[]) => {
      const previous = new Map(
        columnsRef.current.map((column) => [column.id, column.position]),
      );
      const positioned = next.map((column, index) => ({
        ...column,
        position: index,
      }));

      setColumns(positioned);
      columnsRef.current = positioned;

      const changed = positioned.filter(
        (column) => previous.get(column.id) !== column.position,
      );
      if (!changed.length) return;

      void Promise.all(
        changed.map((column) =>
          supabase
            .from("lead_columns")
            .update({ position: column.position })
            .eq("id", column.id),
        ),
      ).then((results) => {
        const failure = results.find((result) => result.error);
        if (failure?.error) {
          setError(`Could not save the new column order: ${failure.error.message}`);
          void loadPage(pageRef.current);
        }
      });
    },
    [loadPage, supabase],
  );

  const moveColumn = useCallback(
    (id: string, direction: -1 | 1) => {
      const current = columnsRef.current;
      const index = current.findIndex((column) => column.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) return;

      const next = [...current];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      reorderColumns(next);
    },
    [reorderColumns],
  );

  const addLead = useCallback(
    async (values: LeadDraft) => {
      const position = await nextLeadPosition(supabase);
      const { data, error: insertError } = await supabase
        .from("leads")
        .insert({ values, position })
        .select("id, values, position")
        .single();

      if (insertError) throw new Error(insertError.message);

      const created = toLead(data as LeadRow);
      if (groupId) await addLeadsToGroup(supabase, groupId, [created.id]);

      await goToFirstPage();
      return created;
    },
    [goToFirstPage, groupId, supabase],
  );

  const updateLead = useCallback(
    async (id: string, values: LeadDraft) => {
      const { data, error: updateError } = await supabase
        .from("leads")
        .update({ values })
        .eq("id", id)
        .select("id, values, position")
        .single();

      if (updateError) throw new Error(updateError.message);

      const next = leadsRef.current.map((lead) =>
        lead.id === id ? toLead(data as LeadRow) : lead,
      );
      setLeads(next);
      leadsRef.current = next;
    },
    [supabase],
  );

  /** Saves one cell without touching the others in the row. */
  const updateCell = useCallback(
    async (lead: Lead, column: LeadColumn, raw: string) => {
      const value =
        column.type === "checkbox"
          ? raw === "true"
            ? "true"
            : raw === "false"
              ? "false"
              : ""
          : raw;

      const previous = lead.values[column.id] ?? "";
      if (previous === value) return;

      const values = { ...lead.values, [column.id]: value };
      if (!value) delete values[column.id];

      const optimistic = leadsRef.current.map((row) =>
        row.id === lead.id ? { ...row, values } : row,
      );
      leadsRef.current = optimistic;
      setLeads(optimistic);

      const { error: updateError } = await supabase
        .from("leads")
        .update({ values })
        .eq("id", lead.id);

      if (updateError) {
        const reverted = leadsRef.current.map((row) =>
          row.id === lead.id ? { ...row, values: { ...lead.values } } : row,
        );
        leadsRef.current = reverted;
        setLeads(reverted);
        setError(`Could not save that cell: ${updateError.message}`);
        throw new Error(updateError.message);
      }
    },
    [supabase],
  );

  const deleteLead = useCallback(
    async (id: string) => {
      const { data, error: deleteError } = await supabase
        .from("leads")
        .delete()
        .eq("id", id)
        .select("id");

      if (deleteError) throw new Error(deleteError.message);
      if (!data?.length) throw rowsNotDeleted(1, 0);

      const next = leadsRef.current.filter((lead) => lead.id !== id);
      setLeads(next);
      leadsRef.current = next;
      setTotal((current) => Math.max(0, current - 1));
    },
    [supabase],
  );

  const deleteLeads = useCallback(
    async (target: string[] | "all") => {
      if (target !== "all" && target.length === 0) return 0;

      let deleted = 0;

      if (target === "all") {
        // Read a batch of ids, delete it, repeat — one giant DELETE would hit
        // the statement timeout on a very large table. Inside a group only the
        // leads of that group are read.
        for (;;) {
          const { data, error: listError } = groupId
            ? await supabase
                .from("lead_group_members")
                .select("lead_id")
                .eq("group_id", groupId)
                .limit(DELETE_BATCH)
            : await supabase
                .from("leads")
                .select("id")
                .order("position", { ascending: true })
                .order("created_at", { ascending: true })
                .limit(DELETE_BATCH);

          if (listError) throw new Error(listError.message);

          const ids = (data ?? [])
            .map((row) => {
              const cells = row as { id?: string; lead_id?: string };
              return cells.id ?? cells.lead_id;
            })
            .filter((id): id is string => Boolean(id));
          if (!ids.length) break;

          await deleteLeadRows(supabase, ids);
          deleted += ids.length;
        }

        pageRef.current = 0;
        setPage(0);
        setLeads([]);
        leadsRef.current = [];
        setTotal(0);
        void loadPage(0);
        return deleted;
      }

      await deleteLeadRows(supabase, target);
      deleted = target.length;

      const removed = new Set(target);
      const next = leadsRef.current.filter((lead) => !removed.has(lead.id));
      setLeads(next);
      leadsRef.current = next;
      setTotal((current) => Math.max(0, current - deleted));
      void loadPage(pageRef.current);
      return deleted;
    },
    [groupId, loadPage, supabase],
  );

  const importLeads = useCallback(
    async (
      drafts: LeadDraft[],
      newHeaders: string[] = [],
      onProgress?: ImportProgress,
      identity?: ImportIdentity,
    ) => {
      if (!drafts.length) return 0;

      // Every header these rows reference, including ones a previous attempt
      // already added: a resumed upload passes no new header names, and the
      // values behind those headers (a LinkedIn URL, for instance) must still
      // land in their column instead of being dropped on the floor.
      const pendingHeaders = new Set<string>(newHeaders);
      for (const draft of drafts) {
        for (const key of Object.keys(draft)) {
          if (isNewHeaderKey(key)) pendingHeaders.add(newHeaderName(key));
        }
      }

      // CSV columns with no matching header are created first so no data is lost.
      const created = new Map<string, LeadColumn>();
      if (pendingHeaders.size) {
        let position = columnsRef.current.length
          ? Math.max(...columnsRef.current.map((column) => column.position)) + 1
          : 0;

        for (const name of pendingHeaders) {
          // A retried import must reuse the header it already added.
          const normalized = normalizeHeader(name);
          const existing = normalized
            ? columnsRef.current.find(
                (column) => normalizeHeader(column.name) === normalized,
              )
            : undefined;

          if (existing) {
            created.set(name, existing);
            continue;
          }

          let column: LeadColumn;
          try {
            column = await insertColumn(supabase, {
              name: name.trim(),
              is_required: false,
              position,
              type: "text",
            });
          } catch (caught) {
            const message =
              caught instanceof Error
                ? caught.message
                : "Could not add the header.";
            throw new Error(
              isNetworkFailure(message)
                ? `The browser could not reach Supabase while adding the header \u201c${name}\u201d. Nothing was imported yet — check your connection and try again.`
                : message,
            );
          }

          created.set(name, column);
          position += 1;
          // Added one at a time so a second header that normalizes to the same
          // name reuses this column instead of creating a duplicate.
          columnsRef.current = [...columnsRef.current, column];
        }

        setColumns(columnsRef.current);
      }

      const rows = drafts.map((draft) => {
        const values: LeadDraft = {};
        for (const [key, value] of Object.entries(draft)) {
          if (!isNewHeaderKey(key)) {
            values[key] = value;
            continue;
          }
          const column = created.get(newHeaderName(key));
          // Never drop a cell silently: that is how a LinkedIn URL goes missing.
          if (!column) {
            throw new Error(
              `The CSV column “${newHeaderName(key)}” could not be matched to a header, so its values were not imported. Rename that CSV column to match one of your headers and try again.`,
            );
          }
          values[column.id] = value;
        }
        return values;
      });

      const base = await nextLeadPosition(supabase);
      const pending = await buildPendingRows({
        supabase,
        rows,
        base,
        columns: columnsRef.current,
        identity,
      });

      let inserted = 0;
      let start = 0;
      let chunkSize = IMPORT_CHUNK;
      const savedIds: string[] = [];

      while (start < pending.length) {
        const chunk = pending.slice(start, start + chunkSize);

        try {
          await insertLeadChunk(supabase, chunk);
          chunk.forEach((row) => savedIds.push(row.id));
        } catch (caught) {
          // A big body is the usual reason a connection is dropped, so retry
          // the same rows in smaller requests before giving up.
          if (
            caught instanceof NetworkFailure &&
            chunk.length > MIN_IMPORT_CHUNK
          ) {
            chunkSize = Math.max(
              MIN_IMPORT_CHUNK,
              Math.floor(chunk.length / 2),
            );
            continue;
          }

          if (inserted > 0) await goToFirstPage();
          throw importFailure(caught, inserted, pending.length);
        }

        inserted += chunk.length;
        start += chunk.length;
        onProgress?.(inserted, pending.length);
      }

      if (groupId && savedIds.length) {
        await addLeadsToGroup(supabase, groupId, savedIds);
      }

      await goToFirstPage();
      return inserted;
    },
    [goToFirstPage, groupId, supabase],
  );

  const reorderLeads = useCallback(
    (next: Lead[]) => {
      const offset = pageRef.current * PAGE_SIZE;
      const indexed = next.map((lead, index) => ({
        ...lead,
        position: offset + index,
      }));
      const previous = new Map(
        leadsRef.current.map((lead) => [lead.id, lead.position]),
      );

      setLeads(indexed);
      leadsRef.current = indexed;

      const changed = indexed.filter(
        (lead) => previous.get(lead.id) !== lead.position,
      );
      if (!changed.length) return;

      void Promise.all(
        changed.map((lead) =>
          supabase
            .from("leads")
            .update({ position: lead.position })
            .eq("id", lead.id),
        ),
      ).then((results) => {
        const failure = results.find((result) => result.error);
        if (failure?.error) {
          setError(`Could not save the new order: ${failure.error.message}`);
        }
      });
    },
    [supabase],
  );

  const exportCsv = useCallback(async () => {
    const current = columnsRef.current;
    if (!current.length) {
      setError("Add a header before exporting.");
      return;
    }

    setExporting({ done: 0, total });
    try {
      const rows: (string | number)[][] = [
        current.map((column) => column.name),
      ];

      let from = 0;
      for (;;) {
        const pageResult = await fetchLeadPage(supabase, groupId, from);
        if (pageResult.error) throw new Error(pageResult.error);

        const batch = pageResult.rows;
        batch.forEach((row) => {
          rows.push(
            current.map((column) => cellToCsv(column, row.values?.[column.id])),
          );
        });

        setExporting({
          done: rows.length - 1,
          total: Math.max(total, rows.length - 1),
        });

        if (batch.length < PAGE_SIZE) break;
        from += PAGE_SIZE;
      }

      const stamp = new Date().toISOString().slice(0, 10);
      downloadCsv(`leads-${stamp}.csv`, rows);
    } catch (caught) {
      setError(`Could not export the CSV: ${messageOf(caught)}`);
    } finally {
      setExporting(null);
    }
  }, [supabase, total, groupId]);

  return {
    columns,
    leads,
    total,
    page,
    pageSize: PAGE_SIZE,
    loading,
    error,
    exporting,
    clearError: () => setError(null),
    reload,
    goToPage,
    addColumn,
    updateColumn,
    deleteColumn,
    deleteColumns,
    deleteLeads,
    reorderColumns,
    moveColumn,
    addLead,
    importLeads,
    updateLead,
    updateCell,
    deleteLead,
    reorderLeads,
    exportCsv,
    messageOf,
  };
}