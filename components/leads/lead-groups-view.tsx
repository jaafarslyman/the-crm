"use client";

import Link from "next/link";
import { MoreHorizontal, Pin, PinOff, Sheet, Trash2 } from "lucide-react";
import Button from "@/components/_ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/_ui/dropdown-menu";
import { formatGroupDate, type LeadGroup } from "@/lib/groups";

type LeadGroupsViewProps = {
  groups: LeadGroup[];
  onRename: (group: LeadGroup) => void;
  onDelete: (group: LeadGroup) => void;
  onTogglePin: (group: LeadGroup) => void;
};

export default function LeadGroupsView({
  groups,
  onRename,
  onDelete,
  onTogglePin,
}: LeadGroupsViewProps) {
  return (
    <div className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-2 sm:p-6 lg:grid-cols-3 xl:grid-cols-4">
      {groups.map((group) => (
        <div
          key={group.id}
          className="group relative overflow-hidden rounded-2xl border border-border bg-white shadow-[0px_1px_2px_rgba(0,0,0,0.04)] transition-shadow duration-200 ease-power3-out hover:shadow-soft"
        >
          <Link
            href={`/leads/groups/${group.id}`}
            className="flex h-full flex-col gap-4 p-4 pr-14 outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <span className="flex size-9 items-center justify-center rounded-xl bg-[#f5f5f7] text-soft">
              <Sheet className="size-4" />
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-1.5">
                <span className="truncate text-[14px] leading-none font-medium text-foreground">
                  {group.name}
                </span>
                {group.is_pinned && (
                  <Pin className="size-3 shrink-0 fill-current text-foreground" />
                )}
              </span>
              <span className="mt-2 block text-[12px] leading-none text-subtle">
                {group.lead_count.toLocaleString()}{" "}
                {group.lead_count === 1 ? "lead" : "leads"}
                <span aria-hidden> · </span>
                {formatGroupDate(group.created_at)}
              </span>
            </span>
          </Link>

          <div className="absolute top-3 right-3 flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => onTogglePin(group)}
              aria-label={group.is_pinned ? "Unpin group" : "Pin group"}
              title={group.is_pinned ? "Unpin group" : "Pin group"}
              className={group.is_pinned ? "text-foreground" : "text-faint hover:text-foreground"}
            >
              {group.is_pinned ? (
                <Pin className="size-3.5 fill-current" />
              ) : (
                <Pin className="size-3.5" />
              )}
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Actions for ${group.name}`}
                  className="text-faint hover:text-foreground"
                >
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-[184px]">
                <DropdownMenuItem onSelect={() => onRename(group)}>
                  Rename
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onTogglePin(group)}>
                  {group.is_pinned ? (
                    <>
                      <PinOff className="size-3.5" />
                      Unpin
                    </>
                  ) : (
                    <>
                      <Pin className="size-3.5" />
                      Pin
                    </>
                  )}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => onDelete(group)}
                  className="text-danger"
                >
                  <Trash2 className="size-3.5" />
                  Delete group
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      ))}
    </div>
  );
}