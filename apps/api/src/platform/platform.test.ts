import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startHarness, type Browser, type Harness } from "../testing/harness.js";

let harness: Harness;
let platform: Browser;
beforeAll(async () => {
  harness = await startHarness();
  platform = await harness.createAdmin("owner");
  await platform.enableTwoFactor();
});
afterAll(() => harness?.stop());

const reason = "Requested by the customer";

describe("control center access", () => {
  it("needs a session, a platform role and two-factor", async () => {
    expect((await harness.browser().get("/platform/overview")).status).toBe(401);
    const support = await harness.createAdmin("support");
    expect((await support.get("/platform/overview")).body.code).toBe("two_factor_required");
    await support.enableTwoFactor();
    expect((await support.get("/platform/overview")).status).toBe(200);
    expect((await support.post("/platform/plans", harness.plan())).status).toBe(403);
    const { owner } = await harness.openWorkspace(platform, "outsider");
    expect((await owner.get("/platform/overview")).status).toBe(403);
  });

  it("refuses requests from other sites", async () => {
    const reply = await platform.send("POST", "/platform/plans", harness.plan(), { origin: "https://evil.example" });
    expect(reply.body.code).toBe("wrong_origin");
  });
});

describe("call centers", () => {
  it("explains a used address by field", async () => {
    const { planId } = await harness.openWorkspace(platform, "taken");
    const reply = await platform.post("/platform/tenants", {
      name: "Copy", slug: "taken", market: "GB", timezone: "Europe/London", planId, seats: 1,
      ownerName: "Someone Else", ownerEmail: "else@copy.test",
    });
    expect(reply.status).toBe(409);
    expect(reply.body.fields.slug).toBeTruthy();
  });

  it("only allows sensible status changes, and suspension takes effect at once", async () => {
    const { id, at, owner } = await harness.openWorkspace(platform, "status");
    const set = (status: string) => platform.put(`/platform/tenants/${id}/status`, { status, reason });
    expect((await owner.get(at)).status).toBe(200);
    expect((await set("suspended")).status).toBe(204);
    expect((await owner.get(at)).body.code).toBe("workspace_suspended");
    expect((await set("active")).status).toBe(204);
    expect((await owner.get(at)).status).toBe(200);
    expect((await set("closed")).status).toBe(204);
    expect((await set("active")).body.code).toBe("invalid_status");
  });

  it("will not sell fewer seats than are in use, or more than the plan allows", async () => {
    const { id, planId, hire } = await harness.openWorkspace(platform, "seats");
    await hire("agent", "agent@seats.test");
    const set = (seats: number) => platform.put(`/platform/tenants/${id}/subscription`, { planId, seats });
    expect((await set(1)).body.code).toBe("seats_in_use");
    expect((await set(51)).body.code).toBe("too_many_seats");
    expect((await set(2)).status).toBe(204);
    const { rows } = await harness.owner.query("select seats, ended_at from subscriptions where tenant_id = $1 order by id", [id]);
    expect(rows.map((row) => [row.seats, row.ended_at !== null])).toEqual([[10, true], [2, false]]);
  });

  it("lets a feature exception win over the plan, and go back", async () => {
    const { id, at, owner } = await harness.openWorkspace(platform, "features");
    const calling = async () =>
      (await owner.get(`${at}/overview`)).body.features.find((item: { key: string }) => item.key === "calling").enabled;
    const set = (enabled: boolean | null) => platform.put(`/platform/tenants/${id}/features`, { feature: "calling", enabled });
    expect(await calling()).toBe(false);
    await set(true);
    expect(await calling()).toBe(true);
    await set(null);
    expect(await calling()).toBe(false);
  });

  it("gives support staff read-only access that is visible and ends", async () => {
    const { id, at, owner } = await harness.openWorkspace(platform, "support");
    expect((await platform.get(at)).status).toBe(404);
    await platform.post(`/platform/tenants/${id}/support`, { reason: "Checking a missing invoice", minutes: 15 });
    expect((await platform.get(`${at}/members`)).status).toBe(200);
    expect((await platform.post(`${at}/teams`, { name: "Sneaky" })).status).toBe(403);
    expect((await owner.get(at)).body.support.reason).toBe("Checking a missing invoice");
    expect((await owner.get(`${at}/audit`)).body.items[0].action).toBe("support.started");
    await platform.post(`/platform/tenants/${id}/support/end`);
    expect((await platform.get(at)).status).toBe(404);
  });
});

describe("money", () => {
  async function issued(slug: string) {
    const workspace = await harness.openWorkspace(platform, slug);
    const { body } = await platform.post("/platform/invoices", { tenantId: workspace.id, dueInDays: 14 });
    await platform.post(`/platform/invoices/${body.id}/issue`);
    return { ...workspace, invoiceId: body.id as string };
  }
  const pay = (invoiceId: string, amountMinor: number, idempotencyKey: string = randomUUID()) =>
    platform.post(`/platform/invoices/${invoiceId}/payments`, {
      idempotencyKey, amountMinor, method: "bank_transfer", reference: "TRF-1001",
    });
  const invoice = async (id: string) => (await platform.get(`/platform/invoices/${id}`)).body;

  it("bills the plan plus seats, once a month", async () => {
    const { id, invoiceId } = await issued("billing");
    expect((await invoice(invoiceId)).totalMinor).toBe(10_000 + 10 * 2_500);
    expect((await platform.post("/platform/invoices", { tenantId: id, dueInDays: 14 })).body.code).toBe("invoice_exists");
  });

  it("keeps separate invoices separate in lists and totals", async () => {
    const before = (await platform.get("/platform/overview")).body.outstanding;
    const usd = (list: { currency: string; amountMinor: number }[]) => list.find((item) => item.currency === "USD")?.amountMinor ?? 0;
    const first = await issued("sum-one");
    await issued("sum-two");
    await pay(first.invoiceId, 5_000);
    const after = (await platform.get("/platform/overview")).body.outstanding;
    expect(usd(after) - usd(before)).toBe(2 * 35_000 - 5_000);
  });

  it("counts a repeated payment once, even when both arrive together", async () => {
    const { invoiceId } = await issued("repeat");
    const key = randomUUID();
    const replies = await Promise.all([pay(invoiceId, 5_000, key), pay(invoiceId, 5_000, key)]);
    expect(replies.map((reply) => reply.status)).toEqual([204, 204]);
    expect((await invoice(invoiceId)).paidMinor).toBe(5_000);
  });

  it("refuses overpayment from two people at once and closes when paid in full", async () => {
    const { invoiceId } = await issued("overpay");
    const replies = await Promise.all([pay(invoiceId, 20_000), pay(invoiceId, 20_000)]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([204, 409]);
    expect((await platform.post(`/platform/invoices/${invoiceId}/void`)).body.code).toBe("invoice_has_payments");
    await pay(invoiceId, 15_000);
    expect((await invoice(invoiceId)).status).toBe("paid");
  });

  it("keeps call credit at zero or above", async () => {
    const { id } = await harness.openWorkspace(platform, "credit");
    const adjust = (amountMinor: number) =>
      platform.post(`/platform/tenants/${id}/credit`, { idempotencyKey: randomUUID(), amountMinor, reason });
    await adjust(1_000);
    expect((await adjust(-1_001)).body.code).toBe("credit_negative");
    await adjust(-400);
    expect((await platform.get(`/platform/tenants/${id}`)).body.creditMinor).toBe(600);
  });

  it("hides drafts from the call center and shows issued invoices", async () => {
    const { id, at, owner } = await harness.openWorkspace(platform, "drafts");
    const { body } = await platform.post("/platform/invoices", { tenantId: id, dueInDays: 7 });
    expect((await owner.get(`${at}/billing`)).body.invoices).toHaveLength(0);
    await platform.post(`/platform/invoices/${body.id}/issue`);
    expect((await owner.get(`${at}/billing`)).body.invoices).toHaveLength(1);
  });

  it("protects customers on a plan from breaking edits", async () => {
    const { planId } = await harness.openWorkspace(platform, "planedit");
    const save = (values: object) => platform.put(`/platform/plans/${planId}`, harness.plan(values));
    expect((await save({ currency: "GBP" })).body.code).toBe("plan_in_use");
    expect((await save({ maxSeats: 5 })).body.code).toBe("plan_in_use");
    expect((await save({ seatMinor: 3_000 })).status).toBe(200);
  });
});
