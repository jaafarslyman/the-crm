"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { LogOut, Sheet, Sparkles } from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/leads", label: "Leads", icon: Sheet },
  { href: "/campaigns", label: "Campaigns", icon: Sparkles },
];

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function AppShell({
  email,
  children,
}: {
  email: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await getSupabaseBrowserClient().auth.signOut();
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background">
      {/* Desktop icon rail */}
      <nav
        aria-label="Main"
        className="hidden w-[68px] shrink-0 flex-col items-center gap-1 border-r border-border bg-[#fbfbfd] py-4 md:flex"
      >
        <Link
          href="/leads"
          title={email || "Personal CRM"}
          className="mb-3 flex size-9 items-center justify-center rounded-xl bg-primary text-[13px] font-semibold text-primary-foreground"
        >
          {(email || "C").slice(0, 1).toUpperCase()}
        </Link>

        {NAV.map((item) => {
          const active = isActive(pathname, item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              title={item.label}
              className={cn(
                "flex w-[56px] flex-col items-center gap-1 rounded-lg py-2 transition-colors duration-150 ease-power3-out",
                active
                  ? "bg-[#f0f0f2] text-foreground"
                  : "text-soft hover:bg-black/5 hover:text-foreground",
              )}
            >
              <Icon className="size-[18px]" />
              <span className="text-[10px] leading-none">{item.label}</span>
            </Link>
          );
        })}

        <button
          type="button"
          onClick={() => void handleSignOut()}
          disabled={signingOut}
          title="Sign out"
          aria-label="Sign out"
          className="mt-auto flex w-[56px] flex-col items-center gap-1 rounded-lg py-2 text-soft transition-colors duration-150 ease-power3-out hover:bg-black/5 hover:text-foreground disabled:opacity-50"
        >
          <LogOut className="size-[18px]" />
          <span className="text-[10px] leading-none">Sign out</span>
        </button>
      </nav>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden pb-16 md:pb-0">
        {children}
      </div>

      {/* Mobile bottom bar */}
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-40 flex h-16 items-stretch gap-1 border-t border-border bg-white/95 px-2 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        {NAV.map((item) => {
          const active = isActive(pathname, item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex flex-1 flex-col items-center justify-center gap-1 rounded-lg transition-colors duration-150 ease-power3-out",
                active ? "text-foreground" : "text-subtle",
              )}
            >
              <Icon className="size-[19px]" />
              <span className="text-[10px] leading-none">{item.label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => void handleSignOut()}
          disabled={signingOut}
          aria-label="Sign out"
          className="flex flex-1 flex-col items-center justify-center gap-1 rounded-lg text-subtle disabled:opacity-50"
        >
          <LogOut className="size-[19px]" />
          <span className="text-[10px] leading-none">Sign out</span>
        </button>
      </nav>
    </div>
  );
}