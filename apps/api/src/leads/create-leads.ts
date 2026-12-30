import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Tx } from "../database/database.js";
import { contactPhones, contacts, leads, leadStages, suppressions } from "../database/schema.js";
import { chooseAgents, readAgents } from "./assignment.js";
import { recordEvents, type EventEntry } from "./lead-access.js";

export interface NewLead {
  name: string;
  company: string | null;
  email: string | null;
  /** International form, the main number first. */
  phones: string[];
  valueMinor: number | null;
  note?: string | null;
}

export type CreateResult = { leadId: string } | { refused: "duplicate" | "blocked" };

interface CreateOptions {
  tenantId: string;
  actor: { id: string | null; name: string };
  sourceId: string | null;
  importId?: string;
  /** A member, the assignment rules, or nobody. */
  owner: { id: string } | "share" | null;
  how: string;
}

/**
 * Creates leads for a form or a whole import batch, with one answer per input in the same order. Numbers that
 * are blocked or already have a lead are refused. The lock stops two people adding the same number together.
 */
export async function createLeads(tx: Tx, input: NewLead[], options: CreateOptions): Promise<CreateResult[]> {
  const { tenantId } = options;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`contacts:${tenantId}`}, 0))`);
  const numbers = [...new Set(input.flatMap((lead) => lead.phones))];
  if (numbers.length === 0) return [];
  const blocked = new Set(
    (
      await tx.select({ number: suppressions.number }).from(suppressions).where(inArray(suppressions.number, numbers))
    ).map((row) => row.number),
  );
  const known = await tx
    .select({ number: contactPhones.number, contactId: contactPhones.contactId, leadId: leads.id })
    .from(contactPhones)
    .leftJoin(leads, and(eq(leads.contactId, contactPhones.contactId), isNull(leads.archivedAt)))
    .where(inArray(contactPhones.number, numbers));
  const contactOf = new Map(known.map((row) => [row.number, row.contactId]));
  const taken = new Set(known.filter((row) => row.leadId).map((row) => row.contactId));

  const [stage] = await tx
    .select({ id: leadStages.id })
    .from(leadStages)
    .where(and(eq(leadStages.kind, "open"), eq(leadStages.isActive, true)))
    .orderBy(leadStages.position)
    .limit(1);
  const ids = await newIds(tx, input.length * 2);

  const results: CreateResult[] = [];
  const accepted: { lead: NewLead; leadId: string; contactId: string; isNew: boolean }[] = [];
  const phoneRows: (typeof contactPhones.$inferInsert)[] = [];
  for (const lead of input) {
    if (lead.phones.some((number) => blocked.has(number))) {
      results.push({ refused: "blocked" });
      continue;
    }
    const existing = lead.phones.map((number) => contactOf.get(number)).filter((id) => id !== undefined);
    if (existing.some((id) => taken.has(id))) {
      results.push({ refused: "duplicate" });
      continue;
    }
    const isNew = existing.length === 0;
    const contactId = existing[0] ?? ids.pop()!;
    const leadId = ids.pop()!;
    taken.add(contactId);
    for (const [index, number] of [...new Set(lead.phones)].entries()) {
      if (contactOf.has(number)) continue;
      contactOf.set(number, contactId);
      phoneRows.push({ tenantId, number, contactId, isPrimary: isNew && index === 0 });
    }
    accepted.push({ lead, leadId, contactId, isNew });
    results.push({ leadId });
  }
  if (accepted.length === 0) return results;

  const added = accepted.filter((item) => item.isNew);
  if (added.length > 0) {
    await tx.insert(contacts).values(
      added.map(({ contactId, lead }) => ({
        id: contactId,
        tenantId,
        name: lead.name,
        company: lead.company,
        email: lead.email,
      })),
    );
  }
  // Someone whose earlier lead was removed by an undo: keep the contact, take the newer details.
  for (const { contactId, lead } of accepted.filter((item) => !item.isNew)) {
    await tx
      .update(contacts)
      .set({ name: lead.name, company: lead.company, email: lead.email })
      .where(eq(contacts.id, contactId));
  }
  if (phoneRows.length > 0) await tx.insert(contactPhones).values(phoneRows);

  const owners = options.owner === "share" ? await chooseAgents(tx, tenantId, accepted.length) : [];
  const ownerOf = (index: number) => (options.owner === "share" ? owners[index] : options.owner?.id) ?? null;
  await tx.insert(leads).values(
    accepted.map(({ leadId, contactId, lead }, index) => ({
      id: leadId,
      tenantId,
      contactId,
      stageId: stage!.id,
      sourceId: options.sourceId,
      importId: options.importId ?? null,
      ownerId: ownerOf(index),
      valueMinor: lead.valueMinor,
    })),
  );
  const names = new Map(owners.length > 0 ? (await readAgents(tx)).map((agent) => [agent.id, agent.name]) : []);
  await recordEvents(
    tx,
    tenantId,
    options.actor,
    accepted.flatMap(({ leadId, lead }, index): EventEntry[] => {
      const events: EventEntry[] = [{ leadId, kind: "created", title: options.how }];
      if (lead.note) events.push({ leadId, kind: "note", title: "Note", body: lead.note });
      const owner = owners[index];
      if (owner) events.push({ leadId, kind: "assigned", title: `Assigned to ${names.get(owner)} automatically` });
      return events;
    }),
  );
  return results;
}

/** Ordered ids from the database, handed out from the end. */
async function newIds(tx: Tx, amount: number): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`select uuidv7() as id from generate_series(1, ${amount})`);
  return rows.map((row) => row.id).reverse();
}
