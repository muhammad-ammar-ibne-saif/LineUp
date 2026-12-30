"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Contrast } from "lucide-react";
import { send } from "@/lib/client-api";
import { cn } from "@/lib/cn";
import { Button } from "./ui";

export interface NavItem {
  href: string;
  label: string;
  exact?: boolean;
  /** Things waiting for this person. */
  waiting?: number;
  /** Starts a new group. */
  separate?: boolean;
}

export function NavLinks({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return items.map(({ href, label, exact, waiting, separate }) => {
    const current = exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
    return (
      <Link
        key={href}
        href={href}
        aria-current={current ? "page" : undefined}
        className={cn(
          "flex min-h-11 items-center justify-between gap-2 rounded-md px-3 text-sm font-medium whitespace-nowrap text-muted hover:text-ink aria-[current]:bg-line aria-[current]:text-ink lg:min-h-9",
          separate && "lg:mt-5",
        )}
      >
        {label}
        {waiting ? (
          <span className="rounded-sm bg-wait-tint px-1.5 py-0.5 text-xs font-semibold text-wait">
            {waiting}
            <span className="sr-only"> waiting</span>
          </span>
        ) : null}
      </Link>
    );
  });
}

export function ThemeToggle() {
  function toggle() {
    const root = document.documentElement;
    const theme = root.dataset.theme === "dark" ? "light" : "dark";
    root.dataset.theme = theme;
    // The server reads this cookie, so pages arrive in the right theme without a flash.
    document.cookie = `theme=${theme}; path=/; max-age=31536000; samesite=lax`;
  }
  return (
    <Button look="quiet" onClick={toggle} aria-label="Switch between light and dark" className="px-2">
      <Contrast aria-hidden className="size-4" />
    </Button>
  );
}

export function SignOut() {
  async function signOut() {
    await send("POST", "/auth/sign-out").catch(() => null);
    // A full load clears anything the last person's pages left in memory.
    window.location.assign("/sign-in");
  }
  return <Button look="quiet" onClick={signOut}>Sign out</Button>;
}

/**
 * Moving between pages does not reload the layout, so this does it: a member sees at most a minute late
 * that support is watching, and lost access closes the page.
 */
export function KeepFresh() {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const timer = setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);
  return null;
}

export function TimeLeft({ until }: { until: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 15_000);
    return () => clearInterval(timer);
  }, []);
  if (now === null) return null;
  const minutes = Math.ceil((new Date(until).getTime() - now) / 60_000);
  return minutes > 0 ? <span>{minutes} min left</span> : <span>Ended</span>;
}
