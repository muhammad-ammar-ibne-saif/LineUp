"use client";

import { useState, type DragEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatMoney, type BoardColumn, type LeadOptions, type LeadRow } from "@callcenter/contracts";
import { useAnnounce } from "@/components/action";
import { RequestFailed, send } from "@/lib/client-api";
import { cn } from "@/lib/cn";
import { MoveLead } from "./lead-actions";

const EDGES = { open: "border-t-edge", won: "border-t-go", lost: "border-t-stop" } as const;

/** Drag a card with a mouse, or use its stage menu by keyboard or touch. */
export function LeadBoard({ at, slug, columns, options, canMove }: { at: string; slug: string; columns: BoardColumn[]; options: LeadOptions; canMove: boolean }) {
  const [dragged, setDragged] = useState<LeadRow | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const router = useRouter();
  const announce = useAnnounce();

  async function drop(event: DragEvent, column: BoardColumn) {
    event.preventDefault();
    const lead = dragged;
    setOver(null);
    setDragged(null);
    if (!lead || lead.stage.id === column.id) return;
    try {
      await send("PUT", `${at}/leads/${lead.id}/stage`, { stageId: column.id, version: lead.version });
      announce(`${lead.name} moved to ${column.name}`);
    } catch (error) {
      if (!(error instanceof RequestFailed)) throw error;
      announce(error.message);
    }
    router.refresh();
  }

  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-4 sm:-mx-8 sm:px-8" tabIndex={0} role="region" aria-label="Pipeline board">
      <div className="flex gap-3">
        {columns.map((column) => (
          <section
            key={column.id}
            aria-label={column.name}
            onDragOver={(event) => {
              if (!dragged) return;
              event.preventDefault();
              setOver(column.id);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null);
            }}
            onDrop={(event) => drop(event, column)}
            className={cn("w-64 shrink-0 rounded-md border border-t-4 border-line bg-panel p-2", EDGES[column.kind], over === column.id && "outline-2 outline-(--focus)")}
          >
            <header className="flex items-baseline justify-between gap-2 px-1 pt-1 pb-3 text-sm">
              <h2 className="font-semibold">{column.name} <span className="font-normal text-muted">{column.count}</span></h2>
              {column.valueMinor > 0 && <span className="text-muted">{formatMoney(column.valueMinor, options.currency)}</span>}
            </header>
            <ul className="grid gap-2">
              {column.leads.map((lead) => (
                <li
                  key={lead.id}
                  draggable={canMove}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", lead.name);
                    setDragged(lead);
                  }}
                  onDragEnd={() => setDragged(null)}
                  className={cn("rounded-md border border-line bg-canvas p-3 text-sm", canMove && "cursor-grab", dragged?.id === lead.id && "opacity-50")}
                >
                  <Link draggable={false} href={`/w/${slug}/leads/${lead.id}`} className="block truncate font-semibold underline-offset-4 hover:underline">{lead.name}</Link>
                  <p className="truncate text-muted">{lead.owner?.name ?? "Unassigned"}</p>
                  {lead.valueMinor !== null && <p className="mt-1">{formatMoney(lead.valueMinor, options.currency)}</p>}
                  {canMove && <MoveLead at={at} lead={lead} options={options} label={`Stage of ${lead.name}`} className="mt-2 min-h-9 px-2 sm:min-h-8" />}
                </li>
              ))}
            </ul>
            {column.count > column.leads.length && (
              <Link href={`/w/${slug}/leads?stage=${column.id}`} className="mt-2 flex min-h-9 items-center px-1 text-sm underline underline-offset-4">See all {column.count}</Link>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
