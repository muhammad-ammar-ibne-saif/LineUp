import type { Request } from "express";
import type { Actor } from "../common/request-context.js";
import type { Tx } from "../database/database.js";
import { auditEvents } from "../database/schema.js";

export interface AuditEntry {
  action: string;
  tenantId?: string | null;
  target?: string | null;
  detail?: Record<string, unknown>;
}

/** Written in the same transaction as the change, so neither can exist without the other. */
export async function recordAudit(tx: Tx, actor: Actor, entry: AuditEntry): Promise<void> {
  await tx.insert(auditEvents).values({
    actorUserId: actor.userId,
    actorName: actor.name,
    ipAddress: actor.ipAddress,
    requestId: actor.requestId,
    action: entry.action,
    tenantId: entry.tenantId ?? null,
    target: entry.target ?? null,
    detail: entry.detail ?? {},
  });
}

export function actorOf(request: Request): Actor {
  const viewer = request.viewer!;
  return { userId: viewer.id, name: viewer.name, ipAddress: request.ip ?? null, requestId: request.requestId! };
}
