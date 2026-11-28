"use client";

import { useEffect, useRef, useState } from "react";
import {
  ClipboardPaste,
  FileUp,
  Link2,
  Loader2,
  Upload,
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
import { Input } from "@/components/_ui/input";
import { Textarea } from "@/components/_ui/textarea";
import { parseCsv } from "@/lib/csv";
import {
  checkboxCellValue,
  matchColumn,
  newHeaderKey,
  type ImportIdentity,
  type LeadColumn,
  type LeadDraft,
} from "@/lib/leads";
import { cn } from "@/lib/utils";

type BulkLeadsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  columns: LeadColumn[];
  onImport: (
    leads: LeadDraft[],
    newHeaders: string[],
    onProgress: (done: number, total: number) => void,
    identity?: ImportIdentity,
  ) => Promise<void>;
};

type Source = "upload" | "drive" | "paste";

type Preview = {
  rows: LeadDraft[];
  matched: string[];
  newHeaders: string[];
  ignored: string[];
};

/** Saved per file so a reloaded page can pick the upload up where it stopped. */
const RESUME_PREFIX = "crm-lead-import:";
/** A stale record would silently skip rows, so it expires after a week. */
const RESUME_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

type ResumeRecord = { done: number; total: number; savedAt: number };

function readResume(key: string): ResumeRecord | null {
  try {
    const raw = window.localStorage.getItem(RESUME_PREFIX + key);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<ResumeRecord>;
    const { done, total, savedAt } = parsed;
    if (
      typeof done !== "number" ||
      typeof total !== "number" ||
      typeof savedAt !== "number"
    ) {
      return null;
    }

    if (Date.now() - savedAt > RESUME_MAX_AGE) {
      clearResume(key);
      return null;
    }

    return { done: Math.min(Math.max(done, 0), total), total, savedAt };
  } catch {
    // Private mode or a full quota: resuming simply is not available.
    return null;
  }
}

function writeResume(key: string, done: number, total: number) {
  try {
    const record: ResumeRecord = { done, total, savedAt: Date.now() };
    window.localStorage.setItem(RESUME_PREFIX + key, JSON.stringify(record));
  } catch {
    // Nothing to do: the import itself still works.
  }
}

function clearResume(key: string) {
  try {
    window.localStorage.removeItem(RESUME_PREFIX + key);
  } catch {
    // Nothing to do.
  }
}

/** Stable key for pasted CSV text, so pasting the same text resumes too. */
function textFingerprint(text: string) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `text:${text.length}:${(hash >>> 0).toString(16)}`;
}

const SOURCES: { id: Source; label: string; icon: typeof Upload }[] = [
  { id: "upload", label: "Upload CSV", icon: Upload },
  { id: "drive", label: "Google Drive", icon: Link2 },
  { id: "paste", label: "Paste CSV", icon: ClipboardPaste },
];

function driveFileId(link: string) {
  const patterns = [
    /\/file\/d\/([a-zA-Z0-9_-]+)/,
    /[?&]id=([a-zA-Z0-9_-]+)/,
    /\/d\/([a-zA-Z0-9_-]+)/,
  ];

  for (const pattern of patterns) {
    const match = link.match(pattern);
    if (match?.[1]) return match[1];
  }

  return null;
}

async function fetchDriveCsv(link: string) {
  const id = driveFileId(link);
  if (!id) throw new Error("That doesn't look like a Google Drive file link.");

  let response: Response;
  try {
    response = await fetch(
      `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`,
    );
  } catch {
    throw new Error(
      "The browser could not download from Google Drive. Make sure the file is shared as \u201cAnyone with the link\u201d, or download it and upload it instead.",
    );
  }

  if (!response.ok) {
    throw new Error(
      `Google Drive returned ${response.status}. Check that the file is shared as \u201cAnyone with the link\u201d.`,
    );
  }

  const text = await response.text();
  if (/^\s*</.test(text) && /<html/i.test(text.slice(0, 800))) {
    throw new Error(
      "Google Drive returned a sign-in page. Share the file as \u201cAnyone with the link\u201d and try again.",
    );
  }

  return text;
}

export default function BulkLeadsDialog({
  open,
  onOpenChange,
  columns,
  onImport,
}: BulkLeadsDialogProps) {
  const [source, setSource] = useState<Source>("upload");
  const [rawText, setRawText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [driveUrl, setDriveUrl] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  // The file this preview came from, and how much of it is already saved.
  const [resumeKey, setResumeKey] = useState<string | null>(null);
  const [resumed, setResumed] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Rows already saved by a failed import, so trying again sends only the rest.
  const importedRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setSource("upload");
    setRawText("");
    setFileName(null);
    setDriveUrl("");
    setPreview(null);
    setParseError(null);
    setImporting(false);
    setProgress(null);
    setImportError(null);
    setResumeKey(null);
    setResumed(0);
    importedRef.current = 0;
  }, [open]);

  function resetPreview() {
    setPreview(null);
    setParseError(null);
    setImportError(null);
    setResumeKey(null);
    setResumed(0);
    importedRef.current = 0;
  }

  function buildPreview(raw: string): Preview {
    const table = parseCsv(raw);

    if (table.length === 0) throw new Error("The CSV is empty.");
    if (table.length < 2) {
      throw new Error("Add a header row and at least one lead below it.");
    }

    const header = table[0].map((cell) => cell.trim());
    const dataRows = table.slice(1);

    const mapping = header.map((name, index) => ({
      index,
      column: matchColumn(columns, name),
    }));

    const matched = mapping.filter(
      (entry): entry is { index: number; column: LeadColumn } =>
        Boolean(entry.column),
    );

    const seen = new Set<string>();
    const duplicates = matched
      .filter((entry) => {
        if (seen.has(entry.column.id)) return true;
        seen.add(entry.column.id);
        return false;
      })
      .map((entry) => entry.column.name);

    if (duplicates.length) {
      throw new Error(
        `More than one CSV column maps to: ${duplicates.join(", ")}.`,
      );
    }

    const missing = columns.filter(
      (column) =>
        column.is_required &&
        !matched.some((entry) => entry.column.id === column.id),
    );

    if (missing.length) {
      throw new Error(
        `The CSV is missing required header${
          missing.length > 1 ? "s" : ""
        }: ${missing.map((column) => column.name).join(", ")}.`,
      );
    }

    // Headers that match nothing become new columns, so columns like a
    // LinkedIn profile URL are imported instead of silently dropped.
    const unmatched = mapping.filter(
      (entry): entry is { index: number; column: undefined } =>
        !entry.column,
    );
    const newHeaders = Array.from(
      new Set(
        unmatched
          .filter((entry) => {
            if (!(header[entry.index]?.trim() ?? "")) return false;
            return dataRows.some(
              (cells) => (cells[entry.index] ?? "").trim() !== "",
            );
          })
          .map((entry) => header[entry.index].trim()),
      ),
    );

    const rows = dataRows
      .map((cells) => {
        const draft: LeadDraft = {};

        matched.forEach(({ index, column }) => {
          const raw = (cells[index] ?? "").trim();
          draft[column.id] =
            column.type === "checkbox" ? checkboxCellValue(raw) : raw;
        });

        unmatched.forEach(({ index }) => {
          const raw = (cells[index] ?? "").trim();
          const name = header[index]?.trim() ?? "";
          if (raw && newHeaders.includes(name)) {
            draft[newHeaderKey(name)] = raw;
          }
        });

        return draft;
      })
      .filter((draft) => Object.values(draft).some(Boolean));

    if (!rows.length) {
      throw new Error("No lead rows found below the CSV header.");
    }

    const ignored = unmatched
      .map((entry) => header[entry.index]?.trim() ?? "")
      .filter((name) => name !== "" && !newHeaders.includes(name));

    return {
      rows,
      matched: matched.map((entry) => entry.column.name),
      newHeaders,
      ignored,
    };
  }

  function applyText(raw: string, key: string = textFingerprint(raw)) {
    setRawText(raw);
    setImportError(null);
    try {
      const next = buildPreview(raw);
      const record = readResume(key);
      // A record only applies to the same number of rows: a changed file is a
      // different import.
      const already = record && record.total === next.rows.length ? record.done : 0;

      importedRef.current = already;
      setResumeKey(key);
      setResumed(already);
      setPreview(next);
      setParseError(null);
    } catch (caught) {
      setPreview(null);
      setResumeKey(null);
      setResumed(0);
      importedRef.current = 0;
      setParseError(
        caught instanceof Error ? caught.message : "Could not read the CSV.",
      );
    }
  }

  function startOver() {
    if (resumeKey) clearResume(resumeKey);
    importedRef.current = 0;
    setResumed(0);
    setImportError(null);
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setFileName(file.name);
    setFetching(true);
    resetPreview();
    try {
      // The same file always produces the same key, so picking it again after
      // an interruption continues where the last attempt stopped.
      applyText(
        await file.text(),
        `file:${file.name}:${file.size}:${file.lastModified}`,
      );
    } catch {
      setParseError("That file could not be read as CSV.");
    } finally {
      setFetching(false);
    }
  }

  async function handleDriveFetch() {
    if (!driveUrl.trim()) {
      setParseError("Paste a Google Drive link first.");
      return;
    }

    setFetching(true);
    resetPreview();
    try {
      const link = driveUrl.trim();
      applyText(
        await fetchDriveCsv(link),
        `drive:${driveFileId(link) ?? link}`,
      );
    } catch (caught) {
      setParseError(
        caught instanceof Error
          ? caught.message
          : "Could not download that file.",
      );
    } finally {
      setFetching(false);
    }
  }

  async function handleImport() {
    if (!preview) return;
    setImporting(true);
    setImportError(null);

    const already = importedRef.current;
    const total = preview.rows.length;
    const key = resumeKey;
    setProgress({ done: already, total });

    try {
      // A retry after a dropped connection sends only the rows that were not
      // saved yet, and reuses the headers the first attempt already added.
      await onImport(
        preview.rows.slice(already),
        preview.newHeaders,
        (done) => {
          importedRef.current = already + done;
          if (key) writeResume(key, importedRef.current, total);
          setProgress({ done: importedRef.current, total });
        },
        key ? { key, rowOffset: already } : undefined,
      );
      if (key) clearResume(key);
      importedRef.current = 0;
      setResumed(0);
      onOpenChange(false);
    } catch (caught) {
      setResumed(importedRef.current);
      setImportError(
        caught instanceof Error ? caught.message : "Could not import the leads.",
      );
    } finally {
      setImporting(false);
      setProgress(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[580px]">
        <DialogHeader>
          <DialogTitle>Add a list of leads</DialogTitle>
          <DialogDescription>
            Upload a CSV file, fetch one from Google Drive, or paste CSV text.
            The first row must contain your header names.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-5 px-6 py-5">
          <div
            role="tablist"
            aria-label="CSV source"
            className="grid grid-cols-3 gap-0.5 rounded-lg bg-[#f5f5f7] p-0.5"
          >
            {SOURCES.map((item) => {
              const Icon = item.icon;
              const active = source === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setSource(item.id);
                    resetPreview();
                  }}
                  className={cn(
                    "flex items-center justify-center gap-1.5 rounded-[7px] px-2 py-2 text-[12.5px] font-medium transition-all duration-150 ease-power3-out",
                    active
                      ? "bg-white text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                      : "text-soft hover:text-foreground",
                  )}
                >
                  <Icon className="size-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>

          {source === "upload" && (
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv,text/plain"
                className="sr-only"
                onChange={(event) => void handleFile(event.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#d2d2d7] bg-[#fbfbfd] px-6 py-9 text-center transition-colors duration-150 hover:border-[#b9b9bf] hover:bg-[#f7f7f9]"
              >
                <span className="flex size-9 items-center justify-center rounded-full bg-white text-soft shadow-[0_0_0_1px_var(--line-strong)]">
                  <FileUp className="size-4" />
                </span>
                <span className="text-[13px] font-medium text-foreground">
                  {fileName ?? "Choose a CSV file"}
                </span>
                <span className="text-[11.5px] text-subtle">
                  .csv files with tens of thousands of rows
                </span>
              </button>
            </div>
          )}

          {source === "drive" && (
            <div className="flex flex-col gap-2">
              <Input
                value={driveUrl}
                onChange={(event) => setDriveUrl(event.target.value)}
                placeholder="https://drive.google.com/file/d/..."
                className="h-10 text-[13px]"
              />
              <p className="text-[11.5px] leading-[1.45] text-subtle">
                The file must be shared as “Anyone with the link”.
              </p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleDriveFetch()}
                disabled={fetching}
                className="mt-1 self-start"
              >
                {fetching ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Link2 className="size-3.5" />
                )}
                Fetch file
              </Button>
            </div>
          )}

          {source === "paste" && (
            <Textarea
              value={rawText}
              onChange={(event) => applyText(event.target.value)}
              placeholder={"Name,Email,Company\nJane Doe,jane@acme.com,Acme\nJohn Smith,john@beta.co,Beta"}
              className="min-h-[180px] font-mono text-[12px]"
              spellCheck={false}
            />
          )}

          {fetching && (
            <p className="flex items-center gap-2 text-[12px] text-soft">
              <Loader2 className="size-3.5 animate-spin" />
              Reading the file…
            </p>
          )}

          {parseError && (
            <p
              role="alert"
              className="rounded-lg bg-[#fef2f2] px-3 py-2.5 text-[12px] leading-[1.45] text-danger"
            >
              {parseError}
            </p>
          )}

          {preview && (
            <div className="rounded-xl border border-border bg-[#fbfbfd] px-4 py-3">
              <p className="text-[12.5px] font-medium text-foreground">
                  {preview.rows.length} lead{preview.rows.length === 1 ? "" : "s"}{" "}
                ready to import
              </p>
              {resumed > 0 && (
                <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px] leading-[1.45] text-[#b45309]">
                  <span>
                    Continuing an interrupted import: {resumed.toLocaleString()}{" "}
                    of {preview.rows.length.toLocaleString()} rows are already
                    saved.
                  </span>
                  <button
                    type="button"
                    onClick={startOver}
                    disabled={importing}
                    className="underline underline-offset-2 hover:text-[#92400e] disabled:opacity-50"
                  >
                    Start over
                  </button>
                </p>
              )}
              <p className="mt-1.5 text-[11.5px] leading-[1.45] text-soft">
                Matched headers: {preview.matched.join(", ")}
              </p>
              <p className="mt-1 text-[11.5px] leading-[1.45] text-subtle">
                Leads that are already in the table are updated with the cells
                they are missing, not added twice.
              </p>
              {preview.newHeaders.length > 0 && (
                <p className="mt-1 text-[11.5px] leading-[1.45] text-soft">
                  New headers to add: {preview.newHeaders.join(", ")}
                </p>
              )}
              {preview.ignored.length > 0 && (
                <p className="mt-1 text-[11.5px] leading-[1.45] text-subtle">
                  Empty CSV columns skipped: {preview.ignored.join(", ")}
                </p>
              )}
            </div>
          )}

          {importError && (
            <p
              role="alert"
              className="rounded-lg bg-[#fef2f2] px-3 py-2.5 text-[12px] leading-[1.45] text-danger"
            >
              {importError}
            </p>
          )}
        </div>

        <DialogFooter className="justify-between">
          <span className="text-[11.5px] text-subtle tabular-nums">
            {progress
              ? `${progress.done.toLocaleString()} of ${progress.total.toLocaleString()} imported`
              : preview
                ? `${(
                    preview.rows.length - resumed
                  ).toLocaleString()} row${
                    preview.rows.length - resumed === 1 ? "" : "s"
                  } to add`
                : "Nothing parsed yet"}
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="md"
              onClick={() => onOpenChange(false)}
              disabled={importing}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={() => void handleImport()}
              disabled={!preview || importing}
              className="min-w-[112px]"
            >
              {importing ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                "Import leads"
              )}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
