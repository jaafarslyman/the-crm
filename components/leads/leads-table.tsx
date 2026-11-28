"use client";

import { useEffect, useRef, useState } from "react";
import { Reorder, useDragControls } from "motion/react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  GripVertical,
  MoreHorizontal,
  Pencil,
  Trash2,
} from "lucide-react";
import Button from "@/components/_ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/_ui/dropdown-menu";
import {
  Table,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/_ui/table";
import { cn } from "@/lib/utils";
import { hrefOf, isHttpUrl, type Lead, type LeadColumn } from "@/lib/leads";

type LeadsTableProps = {
  columns: LeadColumn[];
  leads: Lead[];
  startIndex: number;
  selectedLeadIds: Set<string>;
  allLeadsSelected: boolean;
  selectedColumnIds: Set<string>;
  onToggleLead: (id: string) => void;
  onToggleAllLeads: () => void;
  onToggleColumn: (id: string) => void;
  onReorder: (leads: Lead[]) => void;
  onReorderColumns: (columns: LeadColumn[]) => void;
  onMoveColumn: (columnId: string, direction: -1 | 1) => void;
  onUpdateCell: (
    lead: Lead,
    column: LeadColumn,
    value: string,
  ) => Promise<void>;
  onEditLead: (lead: Lead) => void;
  onDeleteLead: (lead: Lead) => void;
  onEditColumn: (column: LeadColumn) => void;
  onDeleteColumn: (column: LeadColumn) => void;
};

type CellProps = {
  lead: Lead;
  column: LeadColumn;
  onCommit: (value: string) => Promise<void>;
};

function CellEditor({ lead, column, onCommit }: CellProps) {
  const value = lead.values[column.id] ?? "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const cancelled = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  function startEditing() {
    cancelled.current = false;
    setDraft(value);
    setEditing(true);
  }

  async function commit(next: string) {
    if (cancelled.current) {
      cancelled.current = false;
      setEditing(false);
      return;
    }
    setEditing(false);
    if (next === value) return;

    setSaving(true);
    try {
      await onCommit(next);
    } catch {
      // The hook reverts the optimistic value and surfaces the error banner.
    } finally {
      setSaving(false);
    }
  }

  if (column.type === "checkbox") {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <input
          type="checkbox"
          aria-label={column.name}
          checked={value === "true"}
          onChange={(event) =>
            void onCommit(event.target.checked ? "true" : "false")
          }
          className="size-[15px] cursor-pointer accent-[#1d1d1f]"
        />
      </div>
    );
  }

  if (editing) {
    return (
      <input
        ref={inputRef}
        value={draft}
        aria-label={column.name}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => void commit(draft)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void commit(draft);
          } else if (event.key === "Escape") {
            event.preventDefault();
            cancelled.current = true;
            setEditing(false);
          }
        }}
        className="h-7 w-full min-w-0 rounded-md bg-white px-1.5 text-[13px] text-foreground shadow-[0_0_0_1px_var(--ring)] outline-none"
      />
    );
  }

  const url = isHttpUrl(value);

  return (
    <div
      onDoubleClick={(event) => {
        event.preventDefault();
        startEditing();
      }}
      title={value ? `${value} — double-click to edit` : "Click to edit"}
      className={cn(
        "flex h-full w-full min-w-0 items-center",
        saving && "opacity-50",
      )}
    >
      {url ? (
        <a
          href={hrefOf(value)}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => event.stopPropagation()}
          className="truncate text-[#1d4ed8] underline decoration-[#1d4ed8]/30 underline-offset-2 transition-colors hover:decoration-[#1d4ed8]"
        >
          {value}
        </a>
      ) : value ? (
        <button
          type="button"
          onClick={startEditing}
          className="w-full min-w-0 cursor-text truncate text-left"
        >
          {value}
        </button>
      ) : (
        <button
          type="button"
          onClick={startEditing}
          className="w-full min-w-0 cursor-text text-left text-faint"
        >
          —
        </button>
      )}
    </div>
  );
}

type LeadRowProps = {
  lead: Lead;
  index: number;
  columns: LeadColumn[];
  selected: boolean;
  onToggleSelected: () => void;
  onUpdateCell: LeadsTableProps["onUpdateCell"];
  onEdit: (lead: Lead) => void;
  onDelete: (lead: Lead) => void;
};

function LeadRow({
  lead,
  index,
  columns,
  selected,
  onToggleSelected,
  onUpdateCell,
  onEdit,
  onDelete,
}: LeadRowProps) {
  const controls = useDragControls();

  return (
    <Reorder.Item
      as="tr"
      value={lead}
      dragListener={false}
      dragControls={controls}
      className={cn("group", selected ? "bg-[#f7f9ff]" : "bg-white")}
      whileDrag={{
        scale: 1.005,
        boxShadow: "0 10px 30px rgba(0,0,0,0.12)",
        position: "relative",
        zIndex: 30,
      }}
      transition={{ duration: 0.2, ease: [0.25, 1, 0.5, 1] }}
    >
      <TableCell className="w-9 border-r border-border p-0">
        <div className="flex h-[42px] w-full items-center justify-center">
          <input
            type="checkbox"
            aria-label="Select this lead"
            checked={selected}
            onChange={onToggleSelected}
            className="size-[13px] cursor-pointer accent-[#1d1d1f]"
          />
        </div>
      </TableCell>

      <TableCell className="w-12 border-r border-border p-0 text-center text-[11px] text-faint tabular-nums">
        <div className="relative flex h-[42px] w-full items-center justify-center">
          <span className="transition-opacity duration-150 group-hover:opacity-0">
            {String(index + 1).padStart(2, "0")}
          </span>
          <button
            type="button"
            aria-label="Drag lead to reorder"
            onPointerDown={(event) => controls.start(event)}
            className="absolute inset-0 flex cursor-grab touch-none items-center justify-center text-faint opacity-0 transition-opacity duration-150 outline-none select-none group-hover:opacity-100 focus-visible:opacity-100 active:cursor-grabbing"
          >
            <GripVertical className="size-4" />
          </button>
        </div>
      </TableCell>

      {columns.map((column) => (
        <TableCell
          key={column.id}
          className={cn(
            "border-r border-border px-2.5 text-[13px] text-foreground",
            column.type === "checkbox"
              ? "w-[92px] max-w-[92px] min-w-[92px] text-center"
              : "max-w-[320px] min-w-[190px]",
          )}
        >
          <CellEditor
            lead={lead}
            column={column}
            onCommit={(value) => onUpdateCell(lead, column, value)}
          />
        </TableCell>
      ))}

      <TableCell className="sticky right-0 z-10 w-11 border-b border-l border-border bg-white p-0 transition-colors duration-150 group-hover:bg-[#fafafa]">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Lead actions"
              className="mx-auto flex opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-[168px]">
            <DropdownMenuItem onSelect={() => onEdit(lead)}>
              <Pencil className="size-3.5 text-soft" />
              Edit all fields
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => onDelete(lead)}
              className="text-danger data-[highlighted]:bg-[#fef2f2]"
            >
              <Trash2 className="size-3.5" />
              Delete lead
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>
    </Reorder.Item>
  );
}

export default function LeadsTable({
  columns,
  leads,
  startIndex,
  selectedLeadIds,
  allLeadsSelected,
  selectedColumnIds,
  onToggleLead,
  onToggleAllLeads,
  onToggleColumn,
  onReorder,
  onReorderColumns,
  onMoveColumn,
  onUpdateCell,
  onEditLead,
  onDeleteLead,
  onEditColumn,
  onDeleteColumn,
}: LeadsTableProps) {
  const [draggingColumn, setDraggingColumn] = useState<string | null>(null);
  const [overColumn, setOverColumn] = useState<string | null>(null);

  const pageFullySelected =
    leads.length > 0 && leads.every((lead) => selectedLeadIds.has(lead.id));
  const anyRowSelected = allLeadsSelected || selectedLeadIds.size > 0;
  const allRowsChecked = allLeadsSelected || pageFullySelected;

  function dropOn(targetId: string) {
    const sourceId = draggingColumn;
    setDraggingColumn(null);
    setOverColumn(null);
    if (!sourceId || sourceId === targetId) return;

    const from = columns.findIndex((column) => column.id === sourceId);
    const to = columns.findIndex((column) => column.id === targetId);
    if (from < 0 || to < 0) return;

    const next = [...columns];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onReorderColumns(next);
  }

  return (
    <Table className="w-full min-w-[720px] border-separate border-spacing-0 text-[13px]">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="sticky top-0 z-30 w-9 border-r border-b border-border bg-[#fbfbfd] p-0">
            <div className="flex h-10 w-full items-center justify-center">
              <input
                type="checkbox"
                aria-label="Select all rows on this page"
                checked={allRowsChecked}
                ref={(node) => {
                  if (node) node.indeterminate = anyRowSelected && !allRowsChecked;
                }}
                onChange={onToggleAllLeads}
                className="size-[13px] cursor-pointer accent-[#1d1d1f]"
              />
            </div>
          </TableHead>
          <TableHead className="sticky top-0 z-30 w-12 border-r border-b border-border bg-[#fbfbfd] px-2 text-center text-[10px] text-faint">
            #
          </TableHead>

          {columns.map((column, index) => (
            <TableHead
              key={column.id}
              onDragOver={(event) => {
                if (!draggingColumn) return;
                event.preventDefault();
                setOverColumn(column.id);
              }}
              onDragLeave={() =>
                setOverColumn((current) =>
                  current === column.id ? null : current,
                )
              }
              onDrop={(event) => {
                event.preventDefault();
                dropOn(column.id);
              }}
              className={cn(
                "sticky top-0 z-20 h-10 border-r border-b border-border bg-[#fbfbfd] p-0 transition-colors",
                column.type === "checkbox"
                  ? "w-[92px] max-w-[92px] min-w-[92px]"
                  : "max-w-[320px] min-w-[190px]",
                overColumn === column.id &&
                  draggingColumn !== column.id &&
                  "bg-[#eef2ff] shadow-[inset_2px_0_0_#1d4ed8]",
                selectedColumnIds.has(column.id) &&
                  overColumn !== column.id &&
                  "bg-[#eef2ff]",
              )}
            >
              <div className="group/head flex h-10 items-center justify-between gap-1 pr-2 pl-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <input
                    type="checkbox"
                    aria-label={`Select ${column.name} header`}
                    title="Select this header"
                    checked={selectedColumnIds.has(column.id)}
                    onChange={() => onToggleColumn(column.id)}
                    className="size-[13px] shrink-0 cursor-pointer accent-[#1d1d1f] opacity-0 transition-opacity duration-150 group-hover/head:opacity-100 checked:opacity-100"
                  />

                  <span
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", column.id);
                      setDraggingColumn(column.id);
                    }}
                    onDragEnd={() => {
                      setDraggingColumn(null);
                      setOverColumn(null);
                    }}
                    title="Drag to move this column"
                    aria-label={`Move ${column.name} column`}
                    className="flex size-5 shrink-0 cursor-grab items-center justify-center rounded text-faint opacity-0 transition-opacity group-hover/head:opacity-100 active:cursor-grabbing"
                  >
                    <GripVertical className="size-3.5" />
                  </span>

                  <span
                    title={column.is_required ? "Required" : "Optional"}
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      column.is_required
                        ? "bg-[#1d1d1f]"
                        : "border border-[#c7c7cc]",
                    )}
                  />

                  {column.type === "checkbox" && (
                    <span
                      title="Checkbox column"
                      className="flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border border-[#b9b9bf] text-soft"
                    >
                      <Check className="size-2.5" strokeWidth={3} />
                    </span>
                  )}

                  <span className="truncate text-[12px] font-medium text-foreground">
                    {column.name}
                  </span>
                </div>

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Header actions for ${column.name}`}
                      className="opacity-0 group-hover/head:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                    >
                      <MoreHorizontal className="size-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-[200px]">
                    <DropdownMenuItem onSelect={() => onEditColumn(column)}>
                      <Pencil className="size-3.5 text-soft" />
                      Edit header
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      disabled={index === 0}
                      onSelect={() => onMoveColumn(column.id, -1)}
                    >
                      <ArrowLeft className="size-3.5 text-soft" />
                      Move column left
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={index === columns.length - 1}
                      onSelect={() => onMoveColumn(column.id, 1)}
                    >
                      <ArrowRight className="size-3.5 text-soft" />
                      Move column right
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => onDeleteColumn(column)}
                      className="text-danger data-[highlighted]:bg-[#fef2f2]"
                    >
                      <Trash2 className="size-3.5" />
                      Delete header
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </TableHead>
          ))}

          <TableHead className="sticky top-0 right-0 z-40 w-11 border-b border-l border-border bg-[#fbfbfd] p-0">
            <span className="sr-only">Lead actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>

      <Reorder.Group as="tbody" axis="y" values={leads} onReorder={onReorder}>
        {leads.map((lead, index) => (
          <LeadRow
            key={lead.id}
            lead={lead}
            index={startIndex + index}
            columns={columns}
            selected={
              allLeadsSelected || selectedLeadIds.has(lead.id)
            }
            onToggleSelected={() => onToggleLead(lead.id)}
            onUpdateCell={onUpdateCell}
            onEdit={onEditLead}
            onDelete={onDeleteLead}
          />
        ))}
      </Reorder.Group>
    </Table>
  );
}