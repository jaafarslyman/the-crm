"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  ListChecks,
  Loader2,
  LogOut,
  Plus,
  Sheet,
  Trash2,
  X,
} from "lucide-react";
import Button from "@/components/_ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/_ui/dropdown-menu";
import AddLeadsMenu from "@/components/leads/add-leads-menu";
import BulkLeadsDialog from "@/components/leads/bulk-leads-dialog";
import ConfirmDialog from "@/components/leads/confirm-dialog";
import HeaderDialog from "@/components/leads/header-dialog";
import LeadDialog from "@/components/leads/lead-dialog";
import LeadsTable from "@/components/leads/leads-table";
import { useLeads } from "@/components/leads/use-leads";
import {
  leadTitle,
  type ColumnType,
  type Lead,
  type LeadColumn,
} from "@/lib/leads";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

type LeadsWorkspaceProps = {
  email: string;
};

export default function LeadsWorkspace({ email }: LeadsWorkspaceProps) {
  const router = useRouter();
  const {
    columns,
    leads,
    total,
    page,
    pageSize,
    loading,
    error,
    exporting,
    clearError,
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
  } = useLeads();

  const [headerDialog, setHeaderDialog] = useState<{
    column: LeadColumn | null;
  } | null>(null);
  const [leadDialog, setLeadDialog] = useState<{ lead: Lead | null } | null>(
    null,
  );
  const [bulkOpen, setBulkOpen] = useState(false);
  const [leadToDelete, setLeadToDelete] = useState<Lead | null>(null);
  const [columnToDelete, setColumnToDelete] = useState<LeadColumn | null>(null);
  const [selectedLeadIds, setSelectedLeadIds] = useState<Set<string>>(
    new Set(),
  );
  const [allLeadsSelected, setAllLeadsSelected] = useState(false);
  const [selectedColumnIds, setSelectedColumnIds] = useState<Set<string>>(
    new Set(),
  );
  const [bulkDelete, setBulkDelete] = useState<"rows" | "headers" | null>(null);

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const firstRow = total === 0 ? 0 : page * pageSize + 1;
  const lastRow = page * pageSize + leads.length;

  const selectedRowCount = allLeadsSelected ? total : selectedLeadIds.size;
  const selectedHeaderCount = selectedColumnIds.size;

  function clearSelection() {
    setSelectedLeadIds(new Set());
    setAllLeadsSelected(false);
    setSelectedColumnIds(new Set());
  }

  function changePage(target: number) {
    clearSelection();
    goToPage(target);
  }

  function toggleLead(id: string) {
    if (allLeadsSelected) {
      setAllLeadsSelected(false);
      setSelectedLeadIds(new Set(leads.map((lead) => lead.id).filter((leadId) => leadId !== id)));
      return;
    }
    setSelectedLeadIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllLeads() {
    const pageIds = leads.map((lead) => lead.id);
    const everySelected =
      pageIds.length > 0 && pageIds.every((id) => selectedLeadIds.has(id));

    setAllLeadsSelected(false);
    setSelectedLeadIds(everySelected ? new Set() : new Set(pageIds));
  }

  function toggleColumn(id: string) {
    setSelectedColumnIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleSignOut() {
    try {
      await getSupabaseBrowserClient().auth.signOut();
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-border px-5 sm:px-6">
        <h1 className="text-[15px] leading-none font-semibold tracking-[-0.01em]">
          Leads
        </h1>
        <div className="flex items-center gap-2">
          <span className="hidden max-w-[220px] truncate text-[12px] text-subtle sm:block">
            {email}
          </span>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void handleSignOut()}
            aria-label="Sign out"
            title="Sign out"
            className="text-faint hover:text-foreground"
          >
            <LogOut className="size-4" />
          </Button>
        </div>
      </header>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-5 py-3.5 sm:px-6">
        <div className="flex items-center gap-2">
          <AddLeadsMenu
            disabled={!columns.length}
            onSingle={() => setLeadDialog({ lead: null })}
            onBulk={() => setBulkOpen(true)}
          />
          <Button
            variant="secondary"
            size="md"
            onClick={() => setHeaderDialog({ column: null })}
            className="h-9"
          >
            <Plus className="size-3.5" />
            Add header
          </Button>
          <Button
            variant="secondary"
            size="md"
            onClick={() => void exportCsv()}
            disabled={!columns.length || Boolean(exporting)}
            title="Download every lead as a CSV file"
            className="h-9"
          >
            {exporting ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Download className="size-3.5" />
            )}
            {exporting
              ? `Exporting ${exporting.done.toLocaleString()}${
                  exporting.total
                    ? ` / ${exporting.total.toLocaleString()}`
                    : ""
                }`
              : "Export CSV"}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="secondary"
                size="md"
                className="h-9"
                disabled={!columns.length}
              >
                <ListChecks className="size-3.5" />
                Select
                <ChevronDown className="size-3 opacity-50" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-[248px]">
              <DropdownMenuItem
                onSelect={() => {
                  setAllLeadsSelected(false);
                  setSelectedLeadIds(
                    new Set(leads.map((lead) => lead.id)),
                  );
                }}
              >
                Select rows on this page
              </DropdownMenuItem>
              {total > leads.length && (
                <DropdownMenuItem
                  onSelect={() => {
                    setSelectedLeadIds(new Set());
                    setAllLeadsSelected(true);
                  }}
                >
                  Select all {total.toLocaleString()} leads
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onSelect={() =>
                  setSelectedColumnIds(new Set(columns.map((column) => column.id)))
                }
              >
                Select all {columns.length} headers
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={clearSelection}>
                Clear selection
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <span className="text-[12px] text-subtle tabular-nums">
          {total.toLocaleString()} {total === 1 ? "lead" : "leads"}
        </span>
      </div>

      {(selectedRowCount > 0 || selectedHeaderCount > 0) && (
        <div className="mx-5 mb-3 flex shrink-0 flex-wrap items-center gap-2 rounded-xl border border-border bg-[#f7f7fa] px-3 py-2 sm:mx-6">
          <span className="text-[12px] text-soft">
            {[
              selectedRowCount > 0
                ? `${selectedRowCount.toLocaleString()} ${
                    selectedRowCount === 1 ? "row" : "rows"
                  } selected`
                : null,
              selectedHeaderCount > 0
                ? `${selectedHeaderCount} ${
                    selectedHeaderCount === 1 ? "header" : "headers"
                  } selected`
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            {selectedRowCount > 0 && (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setBulkDelete("rows")}
              >
                <Trash2 className="size-3.5" />
                Delete rows
              </Button>
            )}
            {selectedHeaderCount > 0 && (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setBulkDelete("headers")}
              >
                <Trash2 className="size-3.5" />
                Delete headers
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={clearSelection}>
              Clear
            </Button>
          </div>
        </div>
      )}

      {error && (
        <div className="mx-5 mb-3 flex shrink-0 items-start gap-2 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3 py-2.5 sm:mx-6">
          <p className="flex-1 text-[12px] leading-[1.45] text-[#b42318]">
            {error}
          </p>
          <button
            type="button"
            onClick={clearError}
            aria-label="Dismiss error"
            className="text-[#b42318]/70 transition-colors hover:text-[#b42318]"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      <main className="min-h-0 flex-1">
        {loading ? (
          <div className="flex h-full items-center justify-center pb-16">
            <Loader2 className="size-5 animate-spin text-faint" />
          </div>
        ) : columns.length === 0 ? (
          <div className="flex h-full items-center justify-center px-6 pb-16">
            <div className="flex max-w-[320px] flex-col items-center text-center">
              <span className="mb-4 flex size-11 items-center justify-center rounded-2xl bg-[#f5f5f7] text-soft">
                <Sheet className="size-5" />
              </span>
              <h2 className="text-[15px] leading-none font-semibold tracking-[-0.01em]">
                Build your leads table
              </h2>
              <p className="mt-2 text-[12.5px] leading-[1.5] text-soft">
                Start with a header — a column like Name, Email or Company. You
                choose whether each one is required, and whether it holds text
                or a checkbox.
              </p>
              <Button
                variant="primary"
                size="md"
                onClick={() => setHeaderDialog({ column: null })}
                className="mt-5"
              >
                <Plus className="size-4" />
                Add your first header
              </Button>
            </div>
          </div>
        ) : (
          <div className="h-full overflow-auto">
            <LeadsTable
              columns={columns}
              leads={leads}
              startIndex={page * pageSize}
              selectedLeadIds={selectedLeadIds}
              allLeadsSelected={allLeadsSelected}
              selectedColumnIds={selectedColumnIds}
              onToggleLead={toggleLead}
              onToggleAllLeads={toggleAllLeads}
              onToggleColumn={toggleColumn}
              onReorder={reorderLeads}
              onReorderColumns={reorderColumns}
              onMoveColumn={moveColumn}
              onUpdateCell={updateCell}
              onEditLead={(lead) => setLeadDialog({ lead })}
              onDeleteLead={setLeadToDelete}
              onEditColumn={(column) => setHeaderDialog({ column })}
              onDeleteColumn={setColumnToDelete}
            />

            {leads.length === 0 && (
              <div className="flex flex-col items-center gap-1.5 px-6 py-16 text-center">
                <p className="text-[13px] font-medium text-foreground">
                  No leads yet
                </p>
                <p className="text-[12px] text-subtle">
                  Use “Add leads” to add one lead or import a list.
                </p>
              </div>
            )}
          </div>
        )}
      </main>

      {total > 0 && (
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-2.5 sm:px-6">
          <span className="text-[11.5px] text-subtle tabular-nums">
            Showing {firstRow.toLocaleString()}–{lastRow.toLocaleString()} of{" "}
            {total.toLocaleString()}
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => changePage(page - 1)}
              disabled={page === 0 || loading}
              aria-label="Previous page"
            >
              <ChevronLeft className="size-3.5" />
              Previous
            </Button>
            <span className="px-1 text-[11.5px] text-soft tabular-nums">
              Page {page + 1} of {pageCount}
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => changePage(page + 1)}
              disabled={page >= pageCount - 1 || loading}
              aria-label="Next page"
            >
              Next
              <ChevronRight className="size-3.5" />
            </Button>
          </div>
        </footer>
      )}

      <HeaderDialog
        open={headerDialog !== null}
        onOpenChange={(open) => {
          if (!open) setHeaderDialog(null);
        }}
        column={headerDialog?.column ?? null}
        columns={columns}
        onSubmit={async (name, isRequired, type) => {
          if (headerDialog?.column) {
            const patch: {
              name: string;
              is_required: boolean;
              type?: ColumnType;
            } = { name, is_required: isRequired };
            if (headerDialog.column.type !== type) patch.type = type;
            await updateColumn(headerDialog.column.id, patch);
          } else {
            await addColumn(name, isRequired, type);
          }
          setHeaderDialog(null);
        }}
      />

      <LeadDialog
        open={leadDialog !== null}
        onOpenChange={(open) => {
          if (!open) setLeadDialog(null);
        }}
        columns={columns}
        lead={leadDialog?.lead ?? null}
        onSubmit={async (values) => {
          if (leadDialog?.lead) {
            await updateLead(leadDialog.lead.id, values);
          } else {
            await addLead(values);
          }
          setLeadDialog(null);
        }}
      />

      <BulkLeadsDialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        columns={columns}
        onImport={async (rows, newHeaders, onProgress, identity) => {
          await importLeads(rows, newHeaders, onProgress, identity);
        }}
      />

      <ConfirmDialog
        open={leadToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setLeadToDelete(null);
        }}
        title="Delete this lead?"
        description={
          leadToDelete
            ? `${leadTitle(leadToDelete, columns)} will be removed from the table. This can't be undone.`
            : ""
        }
        onConfirm={async () => {
          if (!leadToDelete) return;
          await deleteLead(leadToDelete.id);
          setLeadToDelete(null);
        }}
      />

      <ConfirmDialog
        open={columnToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setColumnToDelete(null);
        }}
        title="Delete this header?"
        description={
          columnToDelete
            ? `“${columnToDelete.name}” and its values in every lead will be removed. This can't be undone.`
            : ""
        }
        onConfirm={async () => {
          if (!columnToDelete) return;
          await deleteColumn(columnToDelete.id);
          setColumnToDelete(null);
        }}
      />

      <ConfirmDialog
        open={bulkDelete !== null}
        onOpenChange={(open) => {
          if (!open) setBulkDelete(null);
        }}
        title={
          bulkDelete === "headers"
            ? "Delete these headers?"
            : allLeadsSelected
              ? "Delete every lead?"
              : "Delete these leads?"
        }
        description={
          bulkDelete === "headers"
            ? `${selectedHeaderCount} ${
                selectedHeaderCount === 1 ? "header" : "headers"
              } and their values in every lead will be removed. This can't be undone.`
            : allLeadsSelected
              ? `All ${total.toLocaleString()} leads in your table will be removed. This can't be undone.`
              : `${selectedRowCount.toLocaleString()} selected ${
                  selectedRowCount === 1 ? "lead" : "leads"
                } will be removed. This can't be undone.`
        }
        onConfirm={async () => {
          if (bulkDelete === "headers") {
            await deleteColumns([...selectedColumnIds]);
          } else {
            await deleteLeads(allLeadsSelected ? "all" : [...selectedLeadIds]);
          }
          setBulkDelete(null);
          clearSelection();
        }}
      />
    </div>
  );
}