import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CallCheck, CallRecord, CallSetup, LeadDetail, Page } from "@callcenter/contracts";
import { startHarness, type Browser, type Harness } from "../testing/harness.js";

let harness: Harness;
let platform: Browser;
beforeAll(async () => {
  harness = await startHarness();
  platform = await harness.createAdmin("owner");
  await platform.enableTwoFactor();
  await harness.callAnytime();
});
afterAll(() => harness?.stop());

type Space = Awaited<ReturnType<Harness["openWorkspace"]>>;
const today = () => new Date().toISOString().slice(0, 10);
let next = 3000;
async function open(slug: string) {
  const space = await harness.openWorkspace(platform, slug);
  await space.owner.put(`${space.at}/call-setup`, harness.anytime);
  return space;
}
async function addLead(space: Space, browser = space.owner, phone = `+1212555${next++}`) {
  const { status, body } = await browser.post(`${space.at}/leads`, {
    name: "Cal Lead", phone, country: "US", company: "", email: "", sourceId: null, valueMinor: null,
  });
  if (status !== 201) throw new Error(JSON.stringify(body));
  return { id: body.id as string, number: phone };
}
const call = (space: Space, lead: { id: string; number: string }, browser = space.owner) =>
  browser.post<CallCheck>(`${space.at}/leads/${lead.id}/calls`, { number: lead.number });
const permit = (space: Space, lead: { id: string; number: string }, values: object = {}, browser = space.owner) =>
  browser.post(`${space.at}/leads/${lead.id}/permissions`, {
    number: lead.number, kind: "live", basis: "written", givenOn: today(), evidence: "Signed form 12", ...values,
  });
const records = async (space: Space, browser = space.owner) =>
  (await browser.get<Page<CallRecord>>(`${space.at}/calls`)).body.items;
const detail = async (space: Space, id: string) => (await space.owner.get<LeadDetail>(`${space.at}/leads/${id}`)).body;
const setup = async (space: Space) => (await space.owner.get<CallSetup>(`${space.at}/call-setup`)).body;

/** Starts a registry check and answers it. */
async function screen(space: Space, meaning: string, file: string, values: Record<string, string> = {}) {
  const { status, body } = await space.owner.post(`${space.at}/screenings`, { market: "US" });
  if (status !== 201) throw new Error(JSON.stringify(body));
  const query = new URLSearchParams({ meaning, reference: "SAN-1001", checkedOn: today(), ...values });
  const reply = await space.owner.post(`${space.at}/screenings/${body.id}/result?${query}`, Buffer.from(file));
  return { id: body.id as string, ...reply };
}

describe("starting a call", () => {
  it("records refusals and allowed calls, and links the outcome", async () => {
    const space = await open("start");
    const lead = await addLead(space);
    expect((await call(space, lead)).body).toMatchObject({ allowed: false, reasons: ["not_screened"] });
    await permit(space, lead);
    expect((await call(space, lead)).body).toMatchObject({ allowed: true, reasons: [] });
    const current = await detail(space, lead.id);
    expect(current.openCall).not.toBeNull();
    const { outcomes } = (await space.owner.get(`${space.at}/lead-options`)).body;
    await space.owner.post(`${space.at}/leads/${lead.id}/outcomes`, {
      outcomeId: outcomes[0].id, note: null, followUpAt: null, version: current.version,
    });
    expect((await records(space)).map((row) => [row.allowed, row.reasons, row.outcome])).toEqual([
      [true, [], "No answer"], [false, ["not_screened"], null],
    ]);
    expect((await detail(space, lead.id)).openCall).toBeNull();
    const { rows } = await harness.owner.query(
      "select rule_id is not null as rule, permission_id is not null as proof from call_checks where allowed and lead_id = $1", [lead.id]);
    expect(rows).toEqual([{ rule: true, proof: true }]);
  });

  it("cannot be used for someone else's lead or a number that is not theirs", async () => {
    const space = await open("others");
    const agent = await space.hire("agent", "agent@others.test");
    const lead = await addLead(space);
    expect((await call(space, lead, agent)).status).toBe(404);
    expect((await call(space, { ...lead, number: "+12125559999" })).status).toBe(404);
    const rival = await open("rivals");
    expect((await call(rival, lead)).status).toBe(404);
    expect(await records(rival)).toEqual([]);
    expect(await records(space, agent)).toEqual([]);
  });

  it("holds the daily limit when calls arrive together", async () => {
    const space = await open("limit");
    const lead = await addLead(space);
    await permit(space, lead);
    const replies = await Promise.all(Array.from({ length: 6 }, () => call(space, lead)));
    expect(replies.map((reply) => reply.status)).toEqual(Array(6).fill(200));
    expect(replies.filter((reply) => reply.body.allowed)).toHaveLength(3);
    expect(replies.filter((reply) => reply.body.reasons.includes("daily_limit"))).toHaveLength(3);
  });

  it("keeps one open call per agent, even when two start at once", async () => {
    const space = await open("single");
    const leads = [await addLead(space), await addLead(space)];
    for (const lead of leads) await permit(space, lead);
    const replies = await Promise.all(leads.map((lead) => call(space, lead)));
    expect(replies.map((reply) => reply.body.allowed)).toEqual([true, true]);
    const { rows } = await harness.owner.query(
      "select count(*)::int as n from calls where tenant_id = $1 and ended_at is null", [space.id]);
    expect(rows[0].n).toBe(1);
  });

  it("blocks at once when someone asks not to be called", async () => {
    const space = await open("optout");
    const lead = await addLead(space);
    await permit(space, lead);
    await space.owner.post(`${space.at}/lead-setup/suppressions`, { phone: lead.number, country: "US", reason: "Complained" });
    expect((await call(space, lead)).body.reasons).toEqual(["do_not_contact"]);
  });

  it("keeps a called lead when its import is undone", async () => {
    const space = await open("undocall");
    const file = Buffer.from("Name,Phone\nCalled One,+12125558001\nIdle One,+12125558002");
    const { body } = await space.owner.post(`${space.at}/imports?name=a.csv`, file);
    await space.owner.post(`${space.at}/imports/${body.id}/start`, { mapping: { name: 0, phone: 1 }, country: "US", sourceName: "List", share: false });
    await expect.poll(async () => (await space.owner.get(`${space.at}/imports/${body.id}`)).body.status, { timeout: 8000 }).toBe("done");
    const { items } = (await space.owner.get(`${space.at}/leads?search=Called`)).body;
    const lead = { id: items[0].id, number: "+12125558001" };
    await permit(space, lead);
    await call(space, lead);
    expect((await space.owner.post(`${space.at}/imports/${body.id}/undo`)).body).toEqual({ removed: 1, kept: 1 });
  });
});

describe("permission", () => {
  it("is granted by managers only, checked by country, and withdrawn by anyone on the lead", async () => {
    const space = await open("permit");
    const agent = await space.hire("agent", "agent@permit.test");
    const lead = await addLead(space, agent);
    expect((await permit(space, lead, {}, agent)).status).toBe(403);
    expect((await permit(space, lead, { basis: "verbal" })).body.fields.basis).toBeTruthy();
    expect((await permit(space, lead, { basis: "customer", kind: "automated" })).status).toBe(422);
    expect((await permit(space, lead, { givenOn: "2999-01-01" })).status).toBe(422);
    expect((await permit(space, lead)).status).toBe(204);
    expect((await call(space, lead, agent)).body.allowed).toBe(true);
    await agent.post(`${space.at}/leads/${lead.id}/permissions/withdraw`, { number: lead.number, evidence: "Said so on the call" });
    expect((await call(space, lead, agent)).body.reasons).toEqual(["not_screened"]);
  });
});

describe("registry checks", () => {
  it("clears numbers the registry did not list and holds the ones it did", async () => {
    const space = await open("registry");
    const [good, bad] = [await addLead(space), await addLead(space)];
    await addLead(space, space.owner, "+14165553111");
    expect((await setup(space)).toScreen).toEqual({ GB: 0, US: 2, CA: 1 });
    const { body } = await space.owner.post(`${space.at}/screenings`, { market: "US" });
    expect((await space.owner.post(`${space.at}/screenings`, { market: "US" })).body.code).toBe("screening_open");
    const file = await space.owner.get<string>(`${space.at}/screenings/${body.id}/file`);
    expect(file.body.split("\r\n")).toEqual(["Phone", good.number.slice(2), bad.number.slice(2)]);
    const query = `meaning=listed&reference=SAN-1&checkedOn=${today()}`;
    const reply = await space.owner.post(`${space.at}/screenings/${body.id}/result?${query}`, Buffer.from(`Phone\n${bad.number.slice(2)}\n2125550000`));
    expect(reply.body).toEqual({ listed: 1, clear: 1, unknown: 1 });
    expect((await call(space, good)).body.allowed).toBe(true);
    expect((await call(space, bad)).body.reasons).toEqual(["registry_listed"]);
    expect((await setup(space)).toScreen.US).toBe(0);
  });

  it("treats numbers missing from a clear list as listed", async () => {
    const space = await open("clearlist");
    const [good, missing] = [await addLead(space), await addLead(space)];
    expect((await screen(space, "clear", `n\n${good.number}`)).body).toMatchObject({ listed: 1, clear: 1 });
    expect((await call(space, missing)).body.reasons).toEqual(["registry_listed"]);
  });

  it("refuses the wrong file, old checks and missing proof, and can be discarded", async () => {
    const space = await open("wrongfile");
    const lead = await addLead(space);
    const wrong = await screen(space, "listed", "n\n2125550000");
    expect(wrong.body.code).toBe("no_matches");
    const finish = (query: object) =>
      space.owner.post(`${space.at}/screenings/${wrong.id}/result?${new URLSearchParams({ meaning: "none", reference: "SAN-1", checkedOn: today(), ...query })}`);
    expect((await finish({ checkedOn: "2020-01-01" })).body.code).toBe("check_too_old");
    expect((await finish({ reference: "" })).status).toBe(422);
    expect((await call(space, lead)).body.reasons).toEqual(["not_screened"]);
    expect((await finish({})).body).toMatchObject({ clear: 1 });
    expect((await call(space, lead)).body.allowed).toBe(true);
    expect((await space.owner.delete(`${space.at}/screenings/${wrong.id}`)).status).toBe(204);
    expect((await call(space, lead)).body.reasons).toEqual(["not_screened"]);
  });

  it("stays inside one workspace", async () => {
    const [mine, theirs] = [await open("mineonly"), await open("theirsonly")];
    const number = "+12125557777";
    const [a, b] = [await addLead(mine, mine.owner, number), await addLead(theirs, theirs.owner, number)];
    const { id } = await screen(mine, "none", "");
    expect((await call(mine, a)).body.allowed).toBe(true);
    expect((await call(theirs, b)).body.reasons).toEqual(["not_screened"]);
    expect((await theirs.owner.get(`${theirs.at}/screenings/${id}/file`)).status).toBe(404);
  });
});

describe("stops and rules", () => {
  it("stops one or all call centers at once, and a call center cannot lift it", async () => {
    const [one, two] = [await open("stopone"), await open("stoptwo")];
    const leads = new Map([[one, await addLead(one)], [two, await addLead(two)]]);
    for (const [space, lead] of leads) await permit(space, lead);
    const why = async (space: Space) => (await call(space, leads.get(space)!)).body.reasons;
    const reason = { reason: "Unusual call spending" };
    await platform.post(`/platform/tenants/${one.id}/calling-stop`, reason);
    expect((await one.owner.delete(`${one.at}/call-setup/pause`)).status).toBe(204);
    expect([await why(one), await why(two)]).toEqual([["platform_stop"], []]);
    expect((await platform.get(`/platform/tenants/${one.id}`)).body.callingStop.reason).toBe(reason.reason);
    await platform.delete(`/platform/tenants/${one.id}/calling-stop`);
    await platform.post("/platform/calling/stop", reason);
    expect((await platform.post("/platform/calling/stop", reason)).body.code).toBe("already_stopped");
    await two.owner.post(`${two.at}/call-setup/pause`, { reason: "Team meeting" });
    expect([await why(one), await why(two)]).toEqual([["platform_stop"], ["platform_stop", "workspace_stop"]]);
    await platform.delete("/platform/calling/stop");
    await two.owner.delete(`${two.at}/call-setup/pause`);
    expect([await why(one), await why(two)]).toEqual([[], []]);
  });

  it("stops the database itself from letting a call center lift the platform's stop", async () => {
    const space = await open("dbstop");
    await platform.post(`/platform/tenants/${space.id}/calling-stop`, { reason: "Under review" });
    const client = await harness.api.connect();
    try {
      await client.query("begin; set local role app_tenant");
      await client.query("select set_config('app.tenant_id', $1, true)", [space.id]);
      const { rowCount } = await client.query("update calling_stops set ended_at = now()");
      expect(rowCount).toBe(0);
    } finally {
      await client.query("rollback");
      client.release();
    }
  });

  it("puts a future rule in force only from its date, and never edits an old one", async () => {
    const support = await harness.createAdmin("support");
    await support.enableTwoFactor();
    const rule = {
      market: "CA", hours: { weekday: { opens: 600, closes: 1020 } }, registryValidDays: 14,
      effectiveFrom: "2099-01-01", note: "Approved by our lawyer, ref 7",
    };
    expect((await support.post("/platform/calling/rules", rule)).status).toBe(403);
    expect((await platform.post("/platform/calling/rules", rule)).status).toBe(204);
    expect((await platform.post("/platform/calling/rules", { ...rule, effectiveFrom: "2020-01-01" })).status).toBe(422);
    const { rules } = (await platform.get("/platform/calling")).body;
    const canada = rules.filter((item: { market: string }) => item.market === "CA");
    expect(canada[0]).toMatchObject({ registryValidDays: 14, current: false });
    expect(canada.filter((item: { current: boolean }) => item.current)).toHaveLength(1);
    for (const table of ["call_rules", "call_checks", "call_permissions"]) {
      await expect(harness.owner.query(`delete from ${table}`)).rejects.toThrow(/append-only|foreign key/);
    }
  });

  it("starts new call centers with cautious hours and refuses odd ones", async () => {
    const space = await harness.openWorkspace(platform, "defaults");
    expect((await setup(space)).hours).toEqual({ weekday: { opens: 540, closes: 1200 }, saturday: { opens: 540, closes: 1200 } });
    const save = (opens: number, closes: number) =>
      space.owner.put(`${space.at}/call-setup`, { hours: { weekday: { opens, closes } }, maxCallsPerDay: 3 });
    expect((await save(600, 600)).status).toBe(422);
    expect((await save(601, 700)).status).toBe(422);
    expect((await save(600, 660)).status).toBe(204);
    expect((await setup(space)).hours).toEqual({ weekday: { opens: 600, closes: 660 } });
  });
});
