"use client";

import { ChevronDown, Plus, Upload, UserPlus } from "lucide-react";
import Button from "@/components/_ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/_ui/dropdown-menu";

type AddLeadsMenuProps = {
  onSingle: () => void;
  onBulk: () => void;
  disabled?: boolean;
};

export default function AddLeadsMenu({
  onSingle,
  onBulk,
  disabled,
}: AddLeadsMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="primary"
          size="md"
          disabled={disabled}
          title={disabled ? "Add a header first" : undefined}
          className="h-9 pr-3 pl-3.5 text-[13px]"
        >
          <Plus className="size-4" strokeWidth={2.2} />
          Add leads
          <ChevronDown className="ml-0.5 size-3.5 text-white/70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[286px] p-1.5">
        <DropdownMenuItem
          onSelect={onSingle}
          className="items-start gap-3 rounded-lg p-2.5"
        >
          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#f5f5f7] text-soft">
            <UserPlus className="size-3.5" />
          </span>
          <span className="flex flex-col gap-1">
            <span className="text-[13px] leading-none font-medium">
              Add a single lead
            </span>
            <span className="text-[11.5px] leading-[1.35] text-subtle">
              Fill in a form built from your headers
            </span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={onBulk}
          className="items-start gap-3 rounded-lg p-2.5"
        >
          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#f5f5f7] text-soft">
            <Upload className="size-3.5" />
          </span>
          <span className="flex flex-col gap-1">
            <span className="text-[13px] leading-none font-medium">
              Add a list of leads
            </span>
            <span className="text-[11.5px] leading-[1.35] text-subtle">
              Upload a CSV, paste a Drive link, or paste text
            </span>
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
