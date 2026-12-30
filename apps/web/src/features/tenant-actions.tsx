"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  adjustCreditSchema,
  changeSubscriptionSchema,
  changeTenantStatusSchema,
  createTenantSchema,
  FEATURES,
  formatMoney,
  MARKETS,
  parseMoney,
  setFeatureSchema,
  startSupportSchema,
  type Plan,
  type TenantDetail,
} from "@callcenter/contracts";
import { ActionDialog } from "@/components/action";
import { Field, number, Select, text, TextArea } from "@/components/form";

const TIMEZONES = {
  GB: ["Europe/London"],
  US: ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"],
  CA: ["America/Toronto", "America/Vancouver", "America/Edmonton", "America/Winnipeg", "America/Regina", "America/Halifax", "America/St_Johns"],
};
export const timezoneOptions = Object.values(TIMEZONES).flat().map((zone) => [zone, zone.replaceAll("_", " ")] as const);

const planOptions = (plans: Plan[], current?: string) =>
  plans
    .filter((plan) => plan.isActive || plan.id === current)
    .map((plan) => [plan.id, `${plan.name}, ${formatMoney(plan.baseMinor, plan.currency)} + ${formatMoney(plan.seatMinor, plan.currency)} a seat`] as const);

const emailNote = (saved: string) => (result: { emailSent: boolean }) =>
  result.emailSent ? `${saved}. Invitation sent` : `${saved}, but the email could not be sent. Resend it from the call center page`;

export function CreateTenant({ plans }: { plans: Plan[] }) {
  const router = useRouter();
  return (
    <ActionDialog
      trigger="Add call center"
      look="solid"
      title="Add a call center"
      description="The owner gets an invitation. The workspace opens once you approve it."
      path="/platform/tenants"
      schema={createTenantSchema}
      read={(form) => ({
        name: text(form, "name"),
        slug: text(form, "slug"),
        market: text(form, "market"),
        timezone: text(form, "timezone"),
        planId: text(form, "planId"),
        seats: number(form, "seats"),
        ownerName: text(form, "ownerName"),
        ownerEmail: text(form, "ownerEmail"),
      })}
      submitLabel="Add and invite owner"
      done={emailNote("Call center added")}
      onDone={(result: { id: string }) => router.push(`/control/tenants/${result.id}`)}
    >
      <Field name="name" label="Company name" />
      <Field name="slug" label="Workspace address" hint="Lowercase letters, numbers and hyphens. It cannot be changed later" />
      <div className="grid gap-5 sm:grid-cols-2">
        <Select name="market" label="Main market" options={Object.entries(MARKETS)} />
        <Select name="timezone" label="Timezone" options={timezoneOptions} />
      </div>
      <Select name="planId" label="Plan" options={planOptions(plans)} />
      <Field name="seats" label="Seats" type="number" min={1} defaultValue={5} />
      <div className="grid gap-5 sm:grid-cols-2">
        <Field name="ownerName" label="Owner name" />
        <Field name="ownerEmail" label="Owner email" type="email" />
      </div>
    </ActionDialog>
  );
}

const CHANGES = {
  active: { trigger: "Activate", title: "Activate this call center?", text: "Its members can sign in and work straight away.", danger: false },
  suspended: { trigger: "Suspend", title: "Suspend this call center?", text: "Everyone loses access at once. No data is deleted.", danger: true },
  closed: { trigger: "Close", title: "Close this call center for good?", text: "This cannot be undone. History and invoices are kept.", danger: true },
};

export function ChangeStatus({ tenantId, to }: { tenantId: string; to: keyof typeof CHANGES }) {
  const change = CHANGES[to];
  return (
    <ActionDialog
      trigger={change.trigger}
      look={change.danger ? "danger" : "solid"}
      danger={change.danger}
      title={change.title}
      description={change.text}
      method="PUT"
      path={`/platform/tenants/${tenantId}/status`}
      schema={changeTenantStatusSchema}
      read={(form) => ({ status: to, reason: text(form, "reason") })}
      submitLabel={change.trigger}
      done="Status changed"
    >
      <TextArea name="reason" label="Reason" hint="Kept in the history" />
    </ActionDialog>
  );
}

export function ChangeSubscription({ tenant, plans }: { tenant: TenantDetail; plans: Plan[] }) {
  return (
    <ActionDialog
      trigger="Change"
      title="Change plan or seats"
      description={`${tenant.seatsUsed} members are active. Applies from the next invoice.`}
      method="PUT"
      path={`/platform/tenants/${tenant.id}/subscription`}
      schema={changeSubscriptionSchema}
      read={(form) => ({ planId: text(form, "planId"), seats: number(form, "seats") })}
      submitLabel="Save"
      done="Subscription changed"
    >
      <Select name="planId" label="Plan" options={planOptions(plans, tenant.planId)} defaultValue={tenant.planId} />
      <Field name="seats" label="Seats" type="number" min={1} defaultValue={tenant.seats} />
    </ActionDialog>
  );
}

export function ChangeFeature({ tenantId, feature }: { tenantId: string; feature: TenantDetail["features"][number] }) {
  return (
    <ActionDialog
      trigger="Change"
      look="quiet"
      title={FEATURES[feature.key]}
      method="PUT"
      path={`/platform/tenants/${tenantId}/features`}
      schema={setFeatureSchema}
      read={(form) => {
        const choice = text(form, "enabled");
        return { feature: feature.key, enabled: choice === "plan" ? null : choice === "on" };
      }}
      submitLabel="Save"
      done="Feature changed"
    >
      <Select
        name="enabled"
        label="Setting"
        defaultValue={feature.override === null ? "plan" : feature.override ? "on" : "off"}
        options={[["plan", `Follow the plan (${feature.inPlan ? "on" : "off"})`], ["on", "Always on"], ["off", "Always off"]]}
      />
    </ActionDialog>
  );
}

export function AdjustCredit({ tenant }: { tenant: TenantDetail }) {
  // A new key per saved change: a double click or retry sends the same one and counts once.
  const [idempotencyKey, renewKey] = useState(() => crypto.randomUUID());
  const router = useRouter();
  return (
    <ActionDialog
      trigger="Adjust credit"
      title="Adjust call credit"
      description={`Balance now: ${formatMoney(tenant.creditMinor, tenant.currency)}`}
      path={`/platform/tenants/${tenant.id}/credit`}
      schema={adjustCreditSchema}
      read={(form) => {
        const amount = parseMoney(text(form, "amountMinor")) ?? Number.NaN;
        return { idempotencyKey, amountMinor: text(form, "direction") === "remove" ? -amount : amount, reason: text(form, "reason") };
      }}
      submitLabel="Save"
      done="Credit adjusted"
      onDone={() => {
        renewKey(crypto.randomUUID());
        router.refresh();
      }}
    >
      <div className="grid gap-5 sm:grid-cols-2">
        <Select name="direction" label="Change" options={[["add", "Add"], ["remove", "Remove"]]} />
        <Field name="amountMinor" label={`Amount (${tenant.currency})`} inputMode="decimal" placeholder="0.00" />
      </div>
      <TextArea name="reason" label="Reason" hint="Kept in the history" />
    </ActionDialog>
  );
}

export function StartSupport({ tenantId }: { tenantId: string }) {
  const router = useRouter();
  return (
    <ActionDialog
      trigger="Open as support"
      title="Open this workspace as support"
      description="You can look but not change anything. The customer sees your name, reason and the time left."
      path={`/platform/tenants/${tenantId}/support`}
      schema={startSupportSchema}
      read={(form) => ({ reason: text(form, "reason"), minutes: number(form, "minutes") })}
      submitLabel="Open workspace"
      done="Support access started"
      onDone={(result: { slug: string }) => router.push(`/w/${result.slug}`)}
    >
      <TextArea name="reason" label="Reason" hint="Shown to the customer" />
      <Select name="minutes" label="For" options={[["15", "15 minutes"], ["30", "30 minutes"], ["60", "1 hour"]]} />
    </ActionDialog>
  );
}
