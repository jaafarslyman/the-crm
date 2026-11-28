"use client";

import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex min-h-24 w-full resize-y rounded-lg border border-line-strong bg-white px-3 py-2.5 text-[13.5px] leading-[1.5] text-foreground outline-none transition-[border-color,box-shadow] duration-150 ease-power3-out placeholder:text-subtle focus-visible:border-[#86868b] focus-visible:ring-2 focus-visible:ring-black/5 disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
