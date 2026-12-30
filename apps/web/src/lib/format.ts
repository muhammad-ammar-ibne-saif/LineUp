export function formatDate(iso: string, timeZone = "UTC"): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone }).format(new Date(iso));
}

export function formatDateTime(iso: string, timeZone = "UTC"): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  }).format(new Date(iso));
}

/** The time on the workspace's clock, in the form a date and time input uses. */
export function clockTime(moment: Date, timeZone: string): string {
  const text = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short", timeZone }).format(moment);
  return text.replace(" ", "T");
}

const ACTIONS: Record<string, string> = {
  "auth.signed_in": "Signed in",
  "auth.signed_in_with_backup_code": "Signed in with a backup code",
  "auth.sign_in_failed": "Sign-in failed",
  "auth.two_factor_started": "Started two-factor setup",
  "auth.two_factor_disabled": "Turned off two-factor",
  "auth.password_changed": "Changed password",
  "auth.sessions_revoked": "Signed out other devices",
  "tenant.created": "Created call center",
  "tenant.active": "Activated call center",
  "tenant.suspended": "Suspended call center",
  "tenant.closed": "Closed call center",
  "subscription.changed": "Changed subscription",
  "feature.changed": "Changed a feature",
  "credit.adjusted": "Adjusted call credit",
  "support.started": "Started support access",
  "support.ended": "Ended support access",
  "plan.created": "Created plan",
  "plan.updated": "Updated plan",
  "invoice.created": "Drafted invoice",
  "invoice.issued": "Issued invoice",
  "invoice.voided": "Voided invoice",
  "payment.recorded": "Recorded payment",
  "member.invited": "Invited member",
  "member.joined": "Joined",
  "member.invitation_resent": "Resent invitation",
  "member.invitation_revoked": "Cancelled invitation",
  "member.updated": "Updated member",
  "member.active": "Restored member",
  "member.suspended": "Suspended member",
  "role.updated": "Changed role access",
  "team.created": "Created team",
  "team.renamed": "Renamed team",
  "team.deleted": "Deleted team",
  "settings.updated": "Changed settings",
  "leads.assigned": "Assigned leads",
  "leads.import_started": "Started an import",
  "leads.import_undone": "Undid an import",
  "leads.stages_changed": "Changed pipeline stages",
  "leads.outcomes_changed": "Changed call outcomes",
  "leads.assignment_changed": "Changed lead assignment",
  "calls.settings_changed": "Changed calling hours",
  "calls.paused": "Paused calling",
  "calls.resumed": "Resumed calling",
  "calls.stopped": "Stopped calling",
  "calls.allowed_again": "Allowed calling again",
  "calls.rule_published": "Published a calling rule",
  "calls.screening_started": "Started a registry check",
  "calls.screening_finished": "Finished a registry check",
  "calls.screening_cancelled": "Discarded a registry check",
  "leads.number_blocked": "Blocked a number",
  "leads.number_unblocked": "Unblocked a number",
};
export const describeAction = (action: string) => ACTIONS[action] ?? action;
