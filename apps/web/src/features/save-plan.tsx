"use client";

import { CURRENCIES, FEATURE_KEYS, FEATURES, parseMoney, savePlanSchema, type Plan } from "@callcenter/contracts";
import { ActionDialog } from "@/components/action";
import { Check, Field, number, Select, text } from "@/components/form";

const amount = (minor?: number) => (minor === undefined ? "" : (minor / 100).toFixed(2));

export function SavePlan({ plan }: { plan?: Plan }) {
  return (
    <ActionDialog
      trigger={plan ? "Edit" : "New plan"}
      look={plan ? "quiet" : "solid"}
      title={plan ? `Edit ${plan.name}` : "New plan"}
      description={plan && plan.tenantCount > 0 ? `${plan.tenantCount} call centers use this plan. New prices apply from their next invoice.` : undefined}
      method={plan ? "PUT" : "POST"}
      path={plan ? `/platform/plans/${plan.id}` : "/platform/plans"}
      schema={savePlanSchema}
      read={(form) => ({
        name: text(form, "name"),
        currency: text(form, "currency"),
        baseMinor: parseMoney(text(form, "baseMinor")) ?? Number.NaN,
        seatMinor: parseMoney(text(form, "seatMinor")) ?? Number.NaN,
        maxSeats: number(form, "maxSeats"),
        isActive: form.has("isActive"),
        features: form.getAll("features"),
      })}
      submitLabel="Save plan"
      done="Plan saved"
    >
      <Field name="name" label="Name" defaultValue={plan?.name} />
      <div className="grid gap-5 sm:grid-cols-2">
        <Select name="currency" label="Currency" options={CURRENCIES.map((item) => [item, item] as const)} defaultValue={plan?.currency} />
        <Field name="maxSeats" label="Most seats allowed" type="number" min={1} defaultValue={plan?.maxSeats} />
        <Field name="baseMinor" label="Monthly fee" inputMode="decimal" placeholder="0.00" defaultValue={amount(plan?.baseMinor)} />
        <Field name="seatMinor" label="Monthly fee per seat" inputMode="decimal" placeholder="0.00" defaultValue={amount(plan?.seatMinor)} />
      </div>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">Included features</legend>
        <div className="grid sm:grid-cols-2">
          {FEATURE_KEYS.map((key) => (
            <Check key={key} name="features" value={key} label={FEATURES[key]} defaultChecked={plan?.features.includes(key)} />
          ))}
        </div>
      </fieldset>
      <Check name="isActive" label="Available to new customers" defaultChecked={plan?.isActive ?? true} />
    </ActionDialog>
  );
}
