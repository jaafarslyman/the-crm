import Link from "next/link";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-medium leading-none outline-none select-none transition-[background-color,color,box-shadow] duration-150 ease-power3-out focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        primary:
          "bg-primary text-primary-foreground shadow-[0px_1px_2px_rgba(0,0,0,0.12)] hover:bg-[#2f2f31]",
        secondary:
          "bg-white text-foreground shadow-[0px_0px_0px_1px_var(--line-strong),0px_1px_2px_rgba(0,0,0,0.04)] hover:bg-[#fafafa]",
        muted:
          "bg-[#f5f5f7] text-foreground hover:bg-[#ebebed]",
        subtle:
          "bg-white text-foreground shadow-[0px_0px_0px_1px_var(--line-strong)] hover:bg-[#fafafa]",
        destructive:
          "bg-[#d92d20] text-white shadow-[0px_1px_2px_rgba(0,0,0,0.12)] hover:bg-[#b42318]",
        ghost: "text-soft hover:bg-black/5 hover:text-foreground",
        nav: "w-full justify-start rounded-lg text-sidebar-foreground hover:text-foreground data-[active=true]:bg-sidebar-primary data-[active=true]:text-foreground",
        item: "w-full items-start justify-start gap-3 rounded-lg text-left font-normal whitespace-normal text-foreground hover:bg-[#f5f5f7]",
        link: "rounded-none text-foreground underline decoration-from-font underline-offset-2 hover:text-soft",
      },
      size: {
        sm: "h-7 px-2.5 text-[12px] leading-none",
        md: "h-9 px-3.5 text-[13px] leading-none",
        icon: "size-[30px] p-0",
        "icon-sm": "size-6 p-0",
        none: "p-0",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "sm",
    },
  },
);

type ButtonProps = VariantProps<typeof buttonVariants> &
  ComponentProps<"button"> & {
    href?: ComponentProps<typeof Link>["href"];
  };

export default function Button({
  variant,
  size,
  className,
  href,
  children,
  type = "button",
  ...props
}: ButtonProps) {
  const classes = cn(buttonVariants({ variant, size }), className);

  if (href) {
    return (
      <Link
        href={href}
        className={classes}
        {...(props as Omit<ComponentProps<typeof Link>, "href" | "className">)}
      >
        {children}
      </Link>
    );
  }

  return (
    <button type={type} className={classes} {...props}>
      {children}
    </button>
  );
}
