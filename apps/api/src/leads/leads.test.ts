import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LeadDetail, LeadOptions, LeadSetup, WorkQueue } from "@callcenter/contracts";
import { startHarness, type Browser, type Harness } from "../testing/harness.js";
import { shareOut } from "./assignment.js";

let harness: Harness;
let platform: Browser;
beforeAll(async () => {
  harness = await startHarness();
  platform = await harness.createAdmin("owner");
  await platform.enableTwoFactor();
});
afterAll(() => harness?.stop());

type Space = Awaited<ReturnType<Harness["openWorkspace"]>>;
let nextNumber = 2000;
async function addLead(space: Space, browser = space.owner, name = "Lena Lead") {
  const reply = await browser.post(`${space.at}/leads`, {
    name, phone: `(415) 555-${nextNumber++}`, country: "US", company: "Acme", email: "", sourceId: null, valueMinor: 50_000,
  });
  if (reply.status !== 201) throw new Error(JSON.stringify(reply));
  return reply.body.id as string;
}
const read = async (space: Space, id: string, browser = space.owner) =>
  (await browser.get<LeadDetail>(`${space.at}/leads/${id}`)).body;
const options = async (space: Space) => (await space.owner.get<LeadOptions>(`${space.at}/lead-options`)).body;
const give = (space: Space, leadIds: string[], memberId: string, browser = space.owner) =>
  browser.post(`${space.at}/leads/assign`, { to: "member", leadIds, memberId });
async function log(space: Space, browser: Browser, id: string, outcome: string, values: object = {}) {
  const { outcomes } = await options(space);
  const { version } = await read(space, id);
  return browser.post(`${space.at}/leads/${id}/outcomes`, {
    outcomeId: outcomes.find((item) => item.name === outcome)!.id, note: null, followUpAt: null, version, ...values,
  });
}
/** A wall-clock time in New York, the test workspaces' timezone. */
const clock = (minutesFromNow: number) => {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/New_York", dateStyle: "short", timeStyle: "short",
  }).format(new Date(Date.now() + minutesFromNow * 60_000));
  return parts.replace(" ", "T");
};

describe("who can see and change a lead", () => {
  let space: Space;
  let agent: Browser;
  let other: Browser;
  let lead: string;
  beforeAll(async () => {
    space = await harness.openWorkspace(platform, "access");
    agent = await space.hire("agent", "agent@access.test");
    other = await space.hire("agent", "other@access.test");
    lead = await addLead(space);
    await give(space, [lead], await space.memberId("agent@access.test"));
  });

  it("limits agents to their own leads everywhere", async () => {
    expect((await agent.get(`${space.at}/leads`)).body.total).toBe(1);
    expect((await other.get(`${space.at}/leads`)).body.total).toBe(0);
    expect((await other.get(`${space.at}/leads/${lead}`)).status).toBe(404);
    expect((await other.post(`${space.at}/leads/${lead}/notes`, { body: "Hi" })).status).toBe(404);
    const board = (await other.get(`${space.at}/leads/board`)).body;
    expect(board.every((column: { count: number }) => column.count === 0)).toBe(true);
    expect((await give(space, [lead], await space.memberId("other@access.test"), other)).status).toBe(403);
  });

  it("lets quality staff look at every lead and change none", async () => {
    const quality = await space.hire("quality", "quality@access.test");
    expect((await quality.get<LeadDetail>(`${space.at}/leads/${lead}`)).body.canWork).toBe(false);
    expect((await quality.post(`${space.at}/leads/${lead}/notes`, { body: "Hi" })).status).toBe(403);
  });

  it("keeps a team lead inside their team", async () => {
    await space.owner.post(`${space.at}/teams`, { name: "Red" });
    const teamId = (await space.directory()).teams[0]!.id;
    const teamLead = await space.hire("team_lead", "lead@access.test");
    expect((await teamLead.get(`${space.at}/leads`)).body.total).toBe(0);
    for (const email of ["agent@access.test", "lead@access.test"]) {
      await space.owner.patch(`${space.at}/members/${await space.memberId(email)}`, { teamId });
    }
    expect((await teamLead.get(`${space.at}/leads`)).body.total).toBe(1);
    expect((await give(space, [lead], await space.memberId("other@access.test"), teamLead)).status).toBe(404);
    expect((await give(space, [lead], await space.memberId("lead@access.test"), teamLead)).body.assigned).toBe(1);
    await give(space, [lead], await space.memberId("agent@access.test"));
  });

  it("hides leads from other workspaces and from platform support", async () => {
    const rival = await harness.openWorkspace(platform, "rival");
    expect((await rival.owner.get(`${rival.at}/leads/${lead}`)).status).toBe(404);
    expect((await give(rival, [lead], await rival.memberId("owner@rival.test"))).body.assigned).toBe(0);
    await platform.post(`/platform/tenants/${space.id}/support`, { reason: "Looking into a problem", minutes: 15 });
    expect((await platform.get(`${space.at}/leads`)).body.total).toBe(0);
    expect((await platform.get(`${space.at}/leads/${lead}`)).status).toBe(404);
    await platform.post(`/platform/tenants/${space.id}/support/end`);
  });

  it("closes the whole area when the plan does not include it", async () => {
    await platform.put(`/platform/tenants/${space.id}/features`, { feature: "lead_management", enabled: false });
    expect((await space.owner.get(`${space.at}/leads`)).body.code).toBe("feature_off");
    await platform.put(`/platform/tenants/${space.id}/features`, { feature: "lead_management", enabled: null });
    expect((await space.owner.get(`${space.at}/leads`)).status).toBe(200);
  });
});

describe("working a lead", () => {
  let space: Space;
  beforeAll(async () => {
    space = await harness.openWorkspace(platform, "work");
  });

  it("refuses the same number however it is written", async () => {
    const add = (phone: string) => space.owner.post(`${space.at}/leads`, {
      name: "Same Person", phone, country: "US", company: "", email: "", sourceId: null, valueMinor: null,
    });
    const replies = await Promise.all([add("(415) 555-1111"), add("+1 415.555.1111")]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([201, 409]);
  });

  it("saves only one of two changes made from the same page", async () => {
    const { stages } = await options(space);
    // Several rounds, because the two only sometimes meet at the lock.
    for (let round = 0; round < 8; round++) {
      const id = await addLead(space);
      const move = (index: number) => space.owner.put(`${space.at}/leads/${id}/stage`, { stageId: stages[index]!.id, version: 1 });
      const replies = await Promise.all([move(1), move(2)]);
      expect(replies.map((reply) => reply.status).sort()).toEqual([204, 409]);
    }
  });

  it("orders the queue by what is due, and an outcome clears the callback", async () => {
    const space = await harness.openWorkspace(platform, "queue");
    const agent = await space.hire("agent", "agent@queue.test");
    const [fresh, due] = [await addLead(space, agent, "Fresh Lead"), await addLead(space, agent, "Due Lead")];
    const later = await addLead(space, agent, "Later Lead");
    expect((await log(space, agent, due, "Call back")).body.fields.followUpAt).toBeTruthy();
    expect((await log(space, agent, due, "Call back", { followUpAt: clock(-60) })).body.code).toBe("invalid_time");
    expect((await log(space, agent, due, "Call back", { followUpAt: clock(60), note: "Prefers mornings" })).status).toBe(204);
    await log(space, agent, later, "Call back", { followUpAt: clock(120) });
    const planned = new Date((await read(space, due)).followUpAt!).getTime() - Date.now();
    expect(Math.abs(planned - 3_600_000)).toBeLessThan(61_000);
    await harness.owner.query("update follow_ups set due_at = now() - interval '1 minute' where lead_id = $1", [due]);

    const queue = async () => (await agent.get<WorkQueue>(`${space.at}/work`)).body;
    expect((await queue()).leads.map((lead) => [lead.id, lead.reason])).toEqual([[due, "due"], [fresh, "new"], [later, "later"]]);
    expect((await agent.get(`${space.at}/work/alerts`)).body.waiting).toBe(1);
    await log(space, agent, due, "No answer");
    expect((await queue()).counts).toEqual({ due: 0, new: 1, open: 1, later: 1 });
  });

  it("closes a lead, clears its plans, and allows it to be reopened", async () => {
    const id = await addLead(space);
    await space.owner.put(`${space.at}/leads/${id}/follow-up`, { dueAt: clock(60), note: null });
    expect((await log(space, space.owner, id, "Sale made")).status).toBe(204);
    const won = await read(space, id);
    expect([won.stage.kind, won.followUp]).toEqual(["won", null]);
    expect((await log(space, space.owner, id, "No answer")).body.code).toBe("lead_closed");
    const { stages } = await options(space);
    await space.owner.put(`${space.at}/leads/${id}/stage`, { stageId: stages[0]!.id, version: won.version });
    expect((await read(space, id)).stage.kind).toBe("open");
  });

  it("blocks every number of someone who asks not to be called", async () => {
    const id = await addLead(space);
    await log(space, space.owner, id, "Do not call");
    const lead = await read(space, id);
    expect(lead.stage.kind).toBe("lost");
    expect(lead.phones.every((phone) => phone.blocked)).toBe(true);
    const setup = (await space.owner.get<LeadSetup>(`${space.at}/lead-setup`)).body;
    expect(setup.suppressions.some((item) => item.number === lead.phones[0]!.number)).toBe(true);
  });

  it("keeps lead history unchangeable", async () => {
    await expect(harness.owner.query("update lead_events set title = 'x'")).rejects.toThrow(/append-only/);
  });
});

describe("handing leads over", () => {
  let space: Space;
  let ana: Browser;
  let ben: Browser;
  let benId: string;
  beforeAll(async () => {
    space = await harness.openWorkspace(platform, "handover");
    ana = await space.hire("agent", "ana@handover.test");
    ben = await space.hire("agent", "ben@handover.test");
    benId = await space.memberId("ben@handover.test");
  });
  const offer = (id: string) => ana.post(`${space.at}/leads/${id}/transfers`, { toMemberId: benId, reason: "Speaks to them already" });
  const received = async () => (await ben.get<WorkQueue>(`${space.at}/work`)).body.received;

  it("moves the lead and its follow-up only when the colleague accepts", async () => {
    const id = await addLead(space, ana);
    await ana.put(`${space.at}/leads/${id}/follow-up`, { dueAt: clock(60), note: "Send quote" });
    expect((await offer(id)).status).toBe(204);
    expect((await offer(id)).body.code).toBe("transfer_pending");
    expect((await read(space, id, ben)).transfer?.mine).toBe("received");
    expect((await ben.post(`${space.at}/leads/${id}/notes`, { body: "Too early" })).status).toBe(403);
    const [transfer] = await received();
    expect((await ana.post(`${space.at}/transfers/${transfer!.id}/accept`)).status).toBe(404);
    expect((await ben.post(`${space.at}/transfers/${transfer!.id}/accept`)).status).toBe(204);
    expect((await read(space, id, ben)).followUp?.note).toBe("Send quote");
    expect((await ana.get(`${space.at}/leads/${id}`)).status).toBe(404);
  });

  it("settles accept and take-back at the same moment one way only", async () => {
    const id = await addLead(space, ana);
    await offer(id);
    const [transfer] = await received();
    const replies = await Promise.all([
      ben.post(`${space.at}/transfers/${transfer!.id}/accept`),
      ana.post(`${space.at}/transfers/${transfer!.id}/cancel`),
    ]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([204, 409]);
  });

  it("drops an offer when a manager reassigns the lead", async () => {
    const id = await addLead(space, ana);
    await offer(id);
    await give(space, [id], await space.memberId("owner@handover.test"));
    expect(await received()).toEqual([]);
  });

  it("returns a leaver's open leads, even while more are being assigned", async () => {
    const leaver = await space.hire("agent", "leaver@handover.test");
    const leaverId = await space.memberId("leaver@handover.test");
    const own = await addLead(space, leaver);
    await leaver.put(`${space.at}/leads/${own}/follow-up`, { dueAt: clock(60), note: "Keep me" });
    const more = [await addLead(space), await addLead(space), await addLead(space)];
    const replies = await Promise.all([
      ...more.map((id) => give(space, [id], leaverId)),
      space.owner.patch(`${space.at}/members/${leaverId}`, { status: "suspended" }),
    ]);
    expect(replies.every((reply) => reply.status < 500)).toBe(true);
    const { rows } = await harness.owner.query("select count(*)::int as n from leads where owner_id = $1", [leaverId]);
    expect(rows[0].n).toBe(0);
    const lead = await read(space, own);
    expect([lead.owner, lead.followUp?.note]).toEqual([null, "Keep me"]);
  });

  it("returns leads when a role loses lead access", async () => {
    const id = await addLead(space, ana);
    await space.owner.put(`${space.at}/roles/${await space.roleId("agent")}/permissions`, { permissions: ["workspace.read"] });
    expect((await read(space, id)).owner).toBeNull();
    await space.owner.put(`${space.at}/roles/${await space.roleId("agent")}/permissions`, { permissions: ["workspace.read", "leads.work"] });
  });
});

describe("setup", () => {
  it("swaps stage names, and protects stages that hold leads", async () => {
    const space = await harness.openWorkspace(platform, "setup");
    await addLead(space);
    const stages = async () => (await space.owner.get<LeadSetup>(`${space.at}/lead-setup`)).body.stages;
    const save = (items: { id: string | null; name: string; kind: string }[]) =>
      space.owner.put(`${space.at}/lead-setup/stages`, { stages: items.map(({ id, name, kind }) => ({ id, name, kind })) });
    const before = await stages();
    const [first, second, ...rest] = before;
    expect((await save([{ ...first!, name: second!.name }, { ...second!, name: first!.name }, ...rest])).status).toBe(204);
    expect((await stages()).slice(0, 2).map((stage) => stage.name)).toEqual([second!.name, first!.name]);
    expect((await save(before.slice(1))).body.code).toBe("stage_in_use");
    expect((await save(before.filter((stage) => stage.kind !== "won"))).status).toBe(422);
    expect((await save([...before.slice(0, 5), { ...before[5]!, kind: "won" }])).status).toBe(422);
    expect((await stages()).length).toBe(before.length);
  });

  it("shares out fairly by turn and by workload", () => {
    const agents = [{ id: "a", openLeads: 0 }, { id: "b", openLeads: 5 }, { id: "c", openLeads: 1 }];
    expect(shareOut(agents, 4, { strategy: "round_robin", maxOpenLeads: null })).toEqual(["a", "b", "c", "a"]);
    expect(shareOut(agents, 4, { strategy: "least_busy", maxOpenLeads: null })).toEqual(["a", "c", "a", "c"]);
    expect(shareOut(agents, 9, { strategy: "round_robin", maxOpenLeads: 3 })).toEqual(["a", "c", "a", "c", "a"]);
    expect(shareOut([], 3, { strategy: "round_robin", maxOpenLeads: null })).toEqual([]);
  });

  it("gives two simultaneous requests different agents' turns", async () => {
    const space = await harness.openWorkspace(platform, "turns");
    await space.hire("agent", "one@turns.test");
    const ids = [await addLead(space), await addLead(space)];
    await Promise.all(ids.map((id) => space.owner.post(`${space.at}/leads/assign`, { to: "share", leadIds: [id], teamId: null })));
    const owners = await Promise.all(ids.map(async (id) => (await read(space, id)).owner!.id));
    expect(new Set(owners).size).toBe(2);
  });
});
