import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ImportDetail, LeadRow, Page, StartImport } from "@callcenter/contracts";
import { startHarness, type Browser, type Harness } from "../testing/harness.js";
import { xlsx, zip } from "../testing/xlsx.js";
import { mapRow, suggestMapping } from "./map-row.js";

let harness: Harness;
let platform: Browser;
beforeAll(async () => {
  harness = await startHarness();
  platform = await harness.createAdmin("owner");
  await platform.enableTwoFactor();
});
afterAll(() => harness?.stop());

type Workspace = Awaited<ReturnType<Harness["openWorkspace"]>>;
const upload = (space: Workspace, file: Buffer | string, name = "leads.csv", browser = space.owner) =>
  browser.post(`${space.at}/imports?name=${encodeURIComponent(name)}`, Buffer.from(file as string));
const start = (space: Workspace, id: string, values: Partial<StartImport> = {}) =>
  space.owner.post(`${space.at}/imports/${id}/start`, {
    mapping: { name: 0, phone: 1 }, country: "US", sourceName: "Spring list", share: false, ...values,
  });
async function finished(space: Workspace, id: string): Promise<ImportDetail> {
  for (let i = 0; i < 100; i++) {
    const { body } = await space.owner.get<ImportDetail>(`${space.at}/imports/${id}`);
    if (body.status !== "queued" && body.status !== "running") return body;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The import did not finish");
}
async function run(space: Workspace, file: Buffer | string, values?: Partial<StartImport>) {
  const uploaded = await upload(space, file);
  if (uploaded.status !== 201) throw new Error(JSON.stringify(uploaded));
  const started = await start(space, uploaded.body.id, values);
  if (started.status !== 204) throw new Error(JSON.stringify(started));
  return finished(space, uploaded.body.id);
}
const leadsOf = async (space: Workspace, query = "") =>
  (await space.owner.get<Page<LeadRow>>(`${space.at}/leads${query}`)).body;
const phone = (i: number) => `+1415555${String(1000 + i)}`;
const list = (from: number, to: number) =>
  ["Name,Phone", ...Array.from({ length: to - from }, (_, i) => `Person ${from + i},${phone(from + i)}`)].join("\n");

describe("reading files", () => {
  it("reads Excel, including numbers stored as numbers", async () => {
    const space = await harness.openWorkspace(platform, "excel");
    const file = xlsx([["Full name", "Mobile"], ["Ada Byron", 4155550123], ["Grace Hopper", "(415) 555-0124"]]);
    const result = await run(space, file);
    expect(result.rows.imported).toBe(2);
    expect((await leadsOf(space)).items.map((lead) => lead.phone).sort()).toEqual(["+1 415 555 0123", "+1 415 555 0124"]);
  });

  it("reads semicolons, a byte order mark, old Windows text and quoted line breaks", async () => {
    const space = await harness.openWorkspace(platform, "csv");
    const file = Buffer.concat([Buffer.from("Name;Phone;Note\n"), Buffer.from("Zo\xeb;4155550130;\"one\ntwo\"\n", "latin1")]);
    expect((await run(space, file)).rows.imported).toBe(1);
    expect((await leadsOf(space)).items[0]!.name).toBe("Zoë");
    expect((await run(space, `\ufeff${list(40, 42)}`)).columns[0]).toBe("Name");
  });

  it("explains files it cannot use", async () => {
    const space = await harness.openWorkspace(platform, "badfiles");
    const refused = async (file: Buffer | string) => (await upload(space, file)).status;
    expect(await refused("")).toBe(422);
    expect(await refused("Name,Phone\n")).toBe(422);
    expect(await refused(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3, 4]))).toBe(422);
    expect(await refused(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))).toBe(422);
    expect(await refused(zip({ "a.xml": "x" }))).toBe(422);
    expect(await refused(zip({ "a.xml": "x" }, 4_000_000_000))).toBe(422);
    expect(await refused(Buffer.alloc(4 * 1024 * 1024 + 1, 65))).toBe(413);
    expect((await space.owner.get(`${space.at}/imports`)).body).toEqual([]);
  });

  it("guesses columns and keeps a lead when only its extras are bad", () => {
    expect(suggestMapping(["First Name", "Last Name", "Phone 1", "Phone 2", "E-mail", "Company"])).toEqual({
      firstName: 0, lastName: 1, phone: 2, otherPhone: 3, email: 4, company: 5,
    });
    expect(mapRow(["Bo", "Li", "020 7946 0000", "nope", "not-an-email"], { firstName: 0, lastName: 1, phone: 2, otherPhone: 3, email: 4 }, "GB"))
      .toMatchObject({ name: "Bo Li", phones: ["+442079460000"], email: null });
  });
});

describe("importing", () => {
  it("explains every row it leaves out", async () => {
    const space = await harness.openWorkspace(platform, "reasons");
    await space.owner.post(`${space.at}/lead-setup/suppressions`, { phone: phone(3), country: "US", reason: "Asked us to stop" });
    await space.owner.post(`${space.at}/leads`, {
      name: "Already Here", phone: phone(4), country: "US", company: "", email: "", sourceId: null, valueMinor: null,
    });
    const file = ["Name,Phone", `Good One,${phone(1)}`, `Same Again,${phone(1)}`, `,${phone(2)}`, `Blocked,${phone(3)}`, `Known,${phone(4)}`, "Bad Phone,12"].join("\n");
    const result = await run(space, file);
    expect(result.rows).toEqual({ pending: 0, imported: 1, duplicate: 2, blocked: 1, invalid: 2 });
    expect(result.problems.map((item) => [item.row, item.status])).toEqual([
      [3, "duplicate"], [4, "invalid"], [5, "blocked"], [6, "duplicate"], [7, "invalid"],
    ]);
  });

  it("never creates the same person twice when two files run together", async () => {
    const space = await harness.openWorkspace(platform, "together");
    const results = await Promise.all([run(space, list(100, 700)), run(space, list(400, 1000))]);
    expect(results.reduce((total, item) => total + item.rows.imported, 0)).toBe(900);
    expect((await leadsOf(space)).total).toBe(900);
  });

  it("continues where a crashed worker stopped", async () => {
    const space = await harness.openWorkspace(platform, "crash");
    const { body } = await upload(space, list(0, 300));
    // As a crash leaves it: started, half done, and the lease has run out.
    await harness.owner.query("update import_rows set status = 'duplicate' where import_id = $1 and row <= 101", [body.id]);
    await harness.owner.query(
      `update lead_imports set status = 'running', lease_until = now() - interval '1 second', country = 'US',
       mapping = '{"name":0,"phone":1}' where id = $1`, [body.id]);
    const result = await finished(space, body.id);
    expect(result.status).toBe("done");
    expect(result.rows).toMatchObject({ pending: 0, imported: 200, duplicate: 100 });
  });

  it("shares leads out evenly and respects each agent's limit", async () => {
    const space = await harness.openWorkspace(platform, "share");
    for (const name of ["a", "b"]) await space.hire("agent", `${name}@share.test`);
    // The owner can work on leads too, so there are three people.
    await space.owner.put(`${space.at}/lead-setup/assignment`, { automatic: true, strategy: "round_robin", teamId: null, maxOpenLeads: 20 });
    await run(space, list(0, 30), { share: true });
    const agents = async () => (await space.owner.get(`${space.at}/lead-options`)).body.agents.map((agent: { openLeads: number }) => agent.openLeads);
    expect(await agents()).toEqual([10, 10, 10]);
    await run(space, list(30, 100), { share: true });
    expect(await agents()).toEqual([20, 20, 20]);
    expect((await leadsOf(space, "?owner=none")).total).toBe(40);
  });

  it("undoes only untouched leads, and the same file can then be imported again", async () => {
    const space = await harness.openWorkspace(platform, "undo");
    const { id } = await run(space, list(0, 5));
    const [worked] = (await leadsOf(space)).items;
    await space.owner.post(`${space.at}/leads/${worked!.id}/notes`, { body: "Spoke to them" });
    expect((await space.owner.post(`${space.at}/imports/${id}/undo`)).body).toEqual({ removed: 4, kept: 1 });
    expect((await space.owner.post(`${space.at}/imports/${id}/undo`)).status).toBe(409);
    expect((await run(space, list(0, 5))).rows).toMatchObject({ imported: 4, duplicate: 1 });
  });

  it("belongs to one workspace and needs the right role", async () => {
    const space = await harness.openWorkspace(platform, "mine");
    const other = await harness.openWorkspace(platform, "theirs");
    const agent = await space.hire("agent", "agent@mine.test");
    const { body } = await upload(space, list(0, 2));
    expect((await other.owner.get(`${other.at}/imports/${body.id}`)).status).toBe(404);
    expect((await other.owner.post(`${other.at}/imports/${body.id}/start`, { mapping: { name: 0, phone: 1 }, country: "US", sourceName: "Theft", share: false })).status).toBe(404);
    expect((await upload(space, list(0, 2), "x.csv", agent)).status).toBe(403);
    expect((await start(space, body.id, { mapping: { name: 0 } as StartImport["mapping"] })).body.fields).toHaveProperty(["mapping.phone"]);
    const both = await Promise.all([start(space, body.id), start(space, body.id)]);
    expect(both.map((reply) => reply.status).sort()).toEqual([204, 409]);
  });
});
