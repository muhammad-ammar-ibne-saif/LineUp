import type { ReactNode } from "react";
import Link from "next/link";
import type { Me } from "@callcenter/contracts";
import { Announcer } from "./action";
import { cn } from "@/lib/cn";
import { NavLinks, type NavItem, SignOut, ThemeToggle } from "./shell-controls";

interface ShellProps {
  name: string;
  me: Me;
  nav: NavItem[];
  /** The live strip above everything. Support access uses it now; calls will share it. */
  live?: ReactNode;
  children: ReactNode;
}

export function Shell({ name, me, nav, live, children }: ShellProps) {
  return (
    <Announcer>
      <a href="#main" className="sr-only z-30 bg-ink px-4 py-3 text-canvas focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to content
      </a>
      {live}
      <div className="lg:grid lg:grid-cols-[14rem_minmax(0,1fr)]">
        <header
          className={cn(
            "border-b border-line px-4 pt-4 lg:sticky lg:flex lg:flex-col lg:border-r lg:border-b-0 lg:px-3 lg:py-5",
            live ? "lg:top-10 lg:h-[calc(100dvh-2.5rem)]" : "lg:top-0 lg:h-dvh",
          )}
        >
          <div className="mb-3 flex items-center justify-between gap-3 lg:mb-6 lg:px-3">
            <p className="truncate font-semibold">{name}</p>
            <div className="flex items-center gap-1 lg:hidden">
              <ThemeToggle />
              <SignOut />
            </div>
          </div>
          <nav aria-label="Main" className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-2 lg:mx-0 lg:grid lg:overflow-visible lg:p-0">
            <NavLinks items={nav} />
          </nav>
          <div className="mt-auto hidden border-t border-line pt-4 text-sm lg:block">
            <Link href="/account" className="block rounded-md px-3 py-2 hover:bg-line/60">
              <span className="block truncate font-medium">{me.user.name}</span>
              <span className="block truncate text-muted">{me.user.email}</span>
            </Link>
            {(me.platformRole ? 1 : 0) + me.workspaces.length > 1 && (
              <Link href="/" className="block rounded-md px-3 py-2 hover:bg-line/60">Switch workspace</Link>
            )}
            <div className="flex items-center justify-between">
              <SignOut />
              <ThemeToggle />
            </div>
          </div>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl px-4 py-8 outline-none sm:px-8 lg:py-10">
          {children}
        </main>
      </div>
    </Announcer>
  );
}
