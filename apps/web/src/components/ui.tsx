import type { ComponentProps, ReactNode } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { cn } from "@/lib/cn";

type Look = "solid" | "outline" | "quiet" | "danger";
const LOOKS: Record<Look, string> = {
  solid: "bg-ink text-canvas hover:opacity-85",
  outline: "border border-edge bg-panel hover:bg-canvas",
  quiet: "hover:bg-line/60",
  danger: "border border-stop text-stop hover:bg-stop-tint",
};
export const buttonClass = (look: Look = "solid", className?: string) =>
  cn(
    "inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 text-sm font-semibold whitespace-nowrap transition-opacity disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9 sm:px-3",
    LOOKS[look],
    className,
  );

export function Button({ look, className, type = "button", ...props }: ComponentProps<"button"> & { look?: Look }) {
  return <button type={type} className={buttonClass(look, className)} {...props} />;
}

export type Tone = "go" | "wait" | "stop" | "off";
const TONES: Record<Tone, string> = {
  go: "bg-go-tint text-go",
  wait: "bg-wait-tint text-wait",
  stop: "bg-stop-tint text-stop",
  off: "bg-line/60 text-muted",
};
const STATUS_TONES: Record<string, Tone> = {
  active: "go", paid: "go", on: "go",
  pending: "wait", issued: "wait", invited: "wait",
  suspended: "stop", overdue: "stop", expired: "stop",
};

export function Status({ value, tone }: { value: string; tone?: Tone }) {
  return (
    <span
      className={cn(
        "inline-block rounded-sm px-2 py-0.5 text-xs font-semibold whitespace-nowrap first-letter:uppercase",
        TONES[tone ?? STATUS_TONES[value] ?? "off"],
      )}
    >
      {value}
    </span>
  );
}

export function PageHeader({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-balance">{title}</h1>
        {note && <div className="mt-1.5 text-sm text-muted">{note}</div>}
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </header>
  );
}

export function Section({ title, note, action, children }: { title: string; note?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-10">
      <div className="mb-3 flex min-h-9 flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">{title}</h2>
          {note && <p className="text-sm text-muted">{note}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export const panelClass = "rounded-md border border-line bg-panel";

export function Table({ label, head, children }: { label: string; head: ReactNode; children: ReactNode }) {
  return (
    <div className={cn(panelClass, "relative overflow-x-auto")} tabIndex={0} role="region" aria-label={label}>
      <table className="w-full text-left text-sm [&_td]:px-4 [&_td]:py-3 [&_th]:px-4 [&_th]:py-2.5 [&_tbody_tr]:border-t [&_tbody_tr]:border-line">
        <thead className="font-stretch-semi-condensed text-muted [&_th]:font-medium [&_th]:whitespace-nowrap">
          <tr>{head}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className={cn(panelClass, "px-6 py-10")}>
      <p className="font-semibold">{title}</p>
      {children && <div className="mt-1 max-w-prose text-sm text-muted">{children}</div>}
    </div>
  );
}

/** Label and value pairs, ruled like a control sheet. */
export function Facts({ items }: { items: [label: string, value: ReactNode][] }) {
  return (
    <dl className={cn(panelClass, "divide-y divide-line text-sm")}>
      {items.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-6 px-4 py-3">
          <dt className="text-muted">{label}</dt>
          <dd className="min-w-0 text-right font-medium wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export const inputClass =
  "min-h-11 w-full rounded-md border border-edge bg-panel px-3 text-base aria-invalid:border-stop disabled:opacity-60 sm:min-h-10 sm:text-sm";

/** Filters are ordinary links and a GET form, so they work without JavaScript and can be bookmarked. */
export function ListFilters({
  search,
  status,
  statuses,
  label,
}: {
  search: string;
  status: string;
  statuses?: readonly string[];
  label: string;
}) {
  const href = (value: string) => {
    const query = new URLSearchParams({ ...(search && { search }), ...(value && { status: value }) }).toString();
    return query ? `?${query}` : "?";
  };
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      {statuses && (
        <nav aria-label="Filter by status" className="flex flex-wrap gap-1">
          {["", ...statuses].map((value) => (
            <Link
              key={value}
              href={href(value)}
              aria-current={value === status ? "true" : undefined}
              className="flex min-h-11 items-center rounded-md px-3 text-sm font-medium text-muted hover:text-ink aria-[current]:bg-line aria-[current]:text-ink sm:min-h-9"
            >
              <span className="first-letter:uppercase">{value || "all"}</span>
            </Link>
          ))}
        </nav>
      )}
      <form role="search" className="relative w-full sm:w-72">
        {status && <input type="hidden" name="status" value={status} />}
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
        <input type="search" name="search" defaultValue={search} aria-label={label} placeholder={label} className={cn(inputClass, "pl-9")} />
      </form>
    </div>
  );
}

export function Pager({ page, pageSize, total, params }: { page: number; pageSize: number; total: number; params: Record<string, string> }) {
  const last = Math.max(1, Math.ceil(total / pageSize));
  if (last === 1) return null;
  const href = (value: number) =>
    `?${new URLSearchParams([...Object.entries(params).filter(([, text]) => text), ["page", String(value)]])}`;
  return (
    <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-4 text-sm">
      <p className="text-muted">
        Page {page} of {last}, {total} in total
      </p>
      <div className="flex gap-2">
        {page > 1 && <Link href={href(page - 1)} className={buttonClass("outline")}>Previous</Link>}
        {page < last && <Link href={href(page + 1)} className={buttonClass("outline")}>Next</Link>}
      </div>
    </nav>
  );
}
