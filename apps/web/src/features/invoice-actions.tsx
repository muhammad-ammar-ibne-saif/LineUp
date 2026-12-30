"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  createInvoiceSchema,
  formatMoney,
  parseMoney,
  PAYMENT_METHODS,
  recordPaymentSchema,
  type InvoiceDetail,
  type TenantDetail,
} from "@callcenter/contracts";
import { ActionDialog } from "@/components/action";
import { Field, number, Select, text } from "@/components/form";

export function CreateInvoice({ tenant }: { tenant: TenantDetail }) {
  const router = useRouter();
  return (
    <ActionDialog
      trigger="New invoice"
      title="Draft this month's invoice"
      description="It includes the plan and seats. The customer sees it only after you issue it."
      path="/platform/invoices"
      schema={createInvoiceSchema}
      read={(form) => ({
        tenantId: tenant.id,
        dueInDays: number(form, "dueInDays"),
        extraLines: text(form, "extraLines.0.description").trim()
          ? [{ description: text(form, "extraLines.0.description"), quantity: 1, unitMinor: parseMoney(text(form, "extraLines.0.unitMinor")) ?? Number.NaN }]
          : [],
      })}
      submitLabel="Create draft"
      done="Draft created"
      onDone={(result: { id: string }) => router.push(`/control/invoices/${result.id}`)}
    >
      <Field name="dueInDays" label="Days to pay" type="number" min={0} defaultValue={14} />
      <div className="grid gap-5 sm:grid-cols-[2fr_1fr]">
        <Field name="extraLines.0.description" label="Extra item (optional)" placeholder="Setup and training" />
        <Field name="extraLines.0.unitMinor" label={`Amount (${tenant.currency})`} inputMode="decimal" placeholder="0.00" />
      </div>
    </ActionDialog>
  );
}

export function RecordPayment({ invoice }: { invoice: InvoiceDetail }) {
  const [idempotencyKey, renewKey] = useState(() => crypto.randomUUID());
  const router = useRouter();
  const due = invoice.totalMinor - invoice.paidMinor;
  return (
    <ActionDialog
      trigger="Record payment"
      look="solid"
      title="Record a payment"
      description={`${formatMoney(due, invoice.currency)} is due. Record money only after it arrives; payments cannot be edited.`}
      path={`/platform/invoices/${invoice.id}/payments`}
      schema={recordPaymentSchema}
      read={(form) => ({
        idempotencyKey,
        amountMinor: parseMoney(text(form, "amountMinor")) ?? Number.NaN,
        method: text(form, "method"),
        reference: text(form, "reference"),
      })}
      submitLabel="Record payment"
      done="Payment recorded"
      onDone={() => {
        renewKey(crypto.randomUUID());
        router.refresh();
      }}
    >
      <div className="grid gap-5 sm:grid-cols-2">
        <Field name="amountMinor" label={`Amount (${invoice.currency})`} inputMode="decimal" defaultValue={(due / 100).toFixed(2)} />
        <Select name="method" label="Method" options={Object.entries(PAYMENT_METHODS)} />
      </div>
      <Field name="reference" label="Bank or receipt reference" />
    </ActionDialog>
  );
}

export function IssueInvoice({ id }: { id: string }) {
  return (
    <ActionDialog
      trigger="Issue"
      look="solid"
      title="Issue this invoice?"
      description="The customer can see it, and the days to pay start now."
      path={`/platform/invoices/${id}/issue`}
      read={() => ({})}
      submitLabel="Issue invoice"
      done="Invoice issued"
    />
  );
}

export function VoidInvoice({ id }: { id: string }) {
  return (
    <ActionDialog
      trigger="Void"
      look="danger"
      danger
      title="Void this invoice?"
      description="This cannot be undone. You can then draft a new one for the same month."
      path={`/platform/invoices/${id}/void`}
      read={() => ({})}
      submitLabel="Void invoice"
      done="Invoice voided"
    />
  );
}
