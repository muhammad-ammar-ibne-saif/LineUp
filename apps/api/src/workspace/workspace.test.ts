import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PASSWORD, startHarness, type Browser, type Harness } from "../testing/harness.js";
import { totp } from "../testing/totp.js";

let harness: Harness;
let platform: Browser;
beforeAll(async () => {
  harness = await startHarness();
  platform = await harness.createAdmin("owner");
  await platform.enableTwoFactor();
});
afterAll(() => harness?.stop());

type Workspace = Awaited<ReturnType<Harness["openWorkspace"]>>;
const memberId = async (workspace: Workspace, email: string) =>
  (await workspace.directory()).members.find((member) => member.email === email)!.id;

describe("tenant isolation", () => {
  let red: Workspace;
  let blue: Workspace;
  beforeAll(async () => {
    red = await harness.openWorkspace(platform, "red");
    blue = await harness.openWorkspace(platform, "blue");
    await blue.owner.post(`${blue.at}/teams`, { name: "Blue team" });
  });

  it("answers the same for another workspace as for one that does not exist", async () => {
    const other = await red.owner.get(blue.at);
    const missing = await red.owner.get("/workspaces/nowhere");
    expect(other.status).toBe(404);
    expect({ ...other.body, requestId: "" }).toEqual({ ...missing.body, requestId: "" });
  });

  it("ignores identifiers that belong to another workspace", async () => {
    const blueMember = await memberId(blue, "owner@blue.test");
    const blueTeam = (await blue.directory()).teams[0]!.id;
    const blueAgent = await blue.roleId("agent");
    expect((await red.owner.patch(`${red.at}/members/${blueMember}`, { status: "suspended" })).status).toBe(404);
    expect((await red.owner.delete(`${red.at}/teams/${blueTeam}`)).status).toBe(404);
    const invite = { name: "Trojan Horse", email: "trojan@red.test", roleId: blueAgent, teamId: null };
    expect((await red.owner.post(`${red.at}/invitations`, invite)).status).toBe(404);
  });

  it("is enforced by the database when application code forgets", async () => {
    const client = await harness.api.connect();
    const tables = [
      "tenants", "roles", "role_permissions", "teams", "memberships", "invitations", "support_sessions", "audit_events",
      "subscriptions", "tenant_features", "invoices", "invoice_lines", "payments", "credit_entries",
    ];
    try {
      // The API login itself can read nothing.
      await expect(client.query("select * from memberships")).rejects.toThrow(/permission denied/);
      await client.query("begin; set local role app_tenant");
      for (const table of tables) {
        const { rowCount } = await client.query(`select * from ${table}`);
        expect([table, rowCount]).toEqual([table, 0]);
      }
      await client.query("select set_config('app.tenant_id', $1, true)", [red.id]);
      for (const table of tables) {
        const key = table === "tenants" ? "id" : "tenant_id";
        const { rows } = await client.query(`select count(*)::int as n from ${table} where ${key} <> $1`, [red.id]);
        expect([table, rows[0].n]).toEqual([table, 0]);
      }
      expect((await client.query("select email from users")).rows).toEqual([{ email: "owner@red.test" }]);
      await expect(
        client.query("insert into teams (tenant_id, name) values ($1, 'Planted')", [blue.id]),
      ).rejects.toThrow(/row-level security/);
    } finally {
      await client.query("rollback");
      client.release();
    }
  });

  it("covers every table that belongs to a call center", async () => {
    const { rows } = await harness.owner.query(`
      select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id'
      where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace and not c.relrowsecurity`);
    expect(rows).toEqual([]);
  });

  it("keeps password hashes and sessions away from tenant and platform roles", async () => {
    for (const role of ["app_tenant", "app_platform"]) {
      for (const table of ["accounts", "sessions", "two_factors", "verifications"]) {
        const { rows } = await harness.owner.query("select has_table_privilege($1, $2, 'select') as ok", [role, table]);
        expect([role, table, rows[0].ok]).toEqual([role, table, false]);
      }
    }
  });

  it("keeps history unchangeable", async () => {
    for (const change of ["update audit_events set action = 'x'", "delete from audit_events", "truncate audit_events"]) {
      await expect(harness.owner.query(change)).rejects.toThrow(/append-only/);
    }
  });
});

describe("invitations and seats", () => {
  it("works once, and an unknown or old link is refused", async () => {
    const workspace = await harness.openWorkspace(platform, "links");
    const email = "agent@links.test";
    await workspace.owner.post(`${workspace.at}/invitations`, {
      name: "Annie Agent", email, roleId: await workspace.roleId("agent"), teamId: null,
    });
    const oldToken = harness.linkFor(email);
    const { id } = (await workspace.directory()).invitations[0]!;
    await workspace.owner.post(`${workspace.at}/invitations/${id}/resend`);
    const token = harness.linkFor(email);
    expect((await harness.browser().get(`/invitations/${oldToken}`)).status).toBe(410);
    const input = { name: "Annie Agent", password: PASSWORD };
    const replies = await Promise.all([1, 2].map(() => harness.browser().post(`/invitations/${token}/register`, input)));
    expect(replies.map((reply) => reply.status).sort()).toEqual([201, 410]);
  });

  it("never stores the link itself", async () => {
    const token = harness.linkFor("agent@links.test");
    const { rows } = await harness.owner.query("select 1 from invitations where token_hash = $1", [token]);
    expect(rows).toHaveLength(0);
  });

  it("gives the last seat to one person when two are invited together", async () => {
    const workspace = await harness.openWorkspace(platform, "lastseat", { seats: 2 });
    const roleId = await workspace.roleId("agent");
    const replies = await Promise.all(
      ["a", "b"].map((name) =>
        workspace.owner.post(`${workspace.at}/invitations`, {
          name: "Racing Agent", email: `${name}@lastseat.test`, roleId, teamId: null,
        }),
      ),
    );
    expect(replies.map((reply) => reply.status).sort()).toEqual([201, 409]);
  });

  it("lets an existing person join a second workspace only as themselves", async () => {
    const first = await harness.openWorkspace(platform, "firstjob");
    const second = await harness.openWorkspace(platform, "secondjob");
    const agent = await first.hire("agent", "both@jobs.test");
    await second.owner.post(`${second.at}/invitations`, {
      name: "Both Jobs", email: "both@jobs.test", roleId: await second.roleId("agent"), teamId: null,
    });
    const token = harness.linkFor("both@jobs.test");
    expect((await harness.browser().post(`/invitations/${token}/register`, { name: "Thief", password: PASSWORD })).status).toBe(409);
    expect((await first.owner.post(`/invitations/${token}/join`)).body.code).toBe("wrong_account");
    expect((await agent.post(`/invitations/${token}/join`)).body).toEqual({ slug: "secondjob" });
    expect((await agent.get("/me")).body.workspaces).toHaveLength(2);
  });
});

describe("roles", () => {
  let workspace: Workspace;
  let manager: Browser;
  beforeAll(async () => {
    workspace = await harness.openWorkspace(platform, "roles");
    manager = await workspace.hire("manager", "manager@roles.test");
  });

  it("stops agents from managing people", async () => {
    const agent = await workspace.hire("agent", "agent@roles.test");
    expect((await agent.get(`${workspace.at}/members`)).status).toBe(403);
    expect((await agent.get(`${workspace.at}/overview`)).status).toBe(200);
  });

  it("stops a manager from creating or touching owners, or changing their own access", async () => {
    const ownerRole = await workspace.roleId("owner");
    const invite = { name: "Second Owner", email: "second@roles.test", roleId: ownerRole, teamId: null };
    expect((await manager.post(`${workspace.at}/invitations`, invite)).body.code).toBe("beyond_own_access");
    const change = async (email: string, input: object) =>
      (await manager.patch(`${workspace.at}/members/${await memberId(workspace, email)}`, input)).body?.code;
    expect(await change("owner@roles.test", { status: "suspended" })).toBe("beyond_own_access");
    expect(await change("agent@roles.test", { roleId: ownerRole })).toBe("beyond_own_access");
    expect(await change("manager@roles.test", { roleId: ownerRole })).toBe("own_access");
  });

  it("does not let someone with role management give out more than they have", async () => {
    const quality = await workspace.roleId("quality");
    const managerRole = await workspace.roleId("manager");
    const set = (browser: Browser, id: string, permissions: string[]) =>
      browser.put(`${workspace.at}/roles/${id}/permissions`, { permissions });
    const base = ["workspace.read", "members.read", "members.manage", "audit.read", "roles.manage"];
    expect((await set(workspace.owner, managerRole, base)).status).toBe(204);
    expect((await set(manager, quality, ["workspace.read", "billing.read"])).body.code).toBe("beyond_own_access");
    expect((await set(manager, managerRole, [...base, "billing.read"])).body.code).toBe("own_access");
    expect((await set(workspace.owner, await workspace.roleId("owner"), [])).body.code).toBe("owner_role");
  });

  it("removes access on the very next request after suspension", async () => {
    const agent = await workspace.hire("agent", "leaver@roles.test");
    await workspace.owner.patch(`${workspace.at}/members/${await memberId(workspace, "leaver@roles.test")}`, { status: "suspended" });
    expect((await agent.get(workspace.at)).status).toBe(404);
  });

  it("keeps at least one owner when two suspend each other", async () => {
    const pair = await harness.openWorkspace(platform, "pair");
    const second = await pair.hire("owner", "second@pair.test");
    const [firstId, secondId] = [await memberId(pair, "owner@pair.test"), await memberId(pair, "second@pair.test")];
    await Promise.all([
      pair.owner.patch(`${pair.at}/members/${secondId}`, { status: "suspended" }),
      second.patch(`${pair.at}/members/${firstId}`, { status: "suspended" }),
    ]);
    const { rows } = await harness.owner.query(
      "select count(*)::int as n from memberships where tenant_id = $1 and status = 'active'", [pair.id]);
    expect(rows[0].n).toBe(1);
  });
});

describe("signing in", () => {
  it("has no public sign-up", async () => {
    const reply = await harness.browser().post("/auth/sign-up/email", { name: "Me", email: "me@x.test", password: PASSWORD });
    expect(reply.status).toBeGreaterThanOrEqual(400);
  });

  it("gives no session until the second factor is right, and records the outcome", async () => {
    const workspace = await harness.openWorkspace(platform, "twofactor");
    const person = await harness.browser();
    await workspace.owner.post(`${workspace.at}/invitations`, {
      name: "Tia Totp", email: "tia@twofactor.test", roleId: await workspace.roleId("agent"), teamId: null,
    });
    const first = await harness.accept("tia@twofactor.test");
    expect((await first.get(workspace.at)).body.code).toBe("two_factor_required");
    const uri = await first.enableTwoFactor();
    expect((await first.get(workspace.at)).status).toBe(200);

    expect((await person.signIn("tia@twofactor.test")).body.twoFactorRedirect).toBe(true);
    expect((await person.get("/me")).status).toBe(401);
    expect((await person.post("/auth/two-factor/verify-totp", { code: "000000" })).status).toBeGreaterThanOrEqual(400);
    expect((await person.get("/me")).status).toBe(401);
    expect((await person.post("/auth/two-factor/verify-totp", { code: totp(uri) })).status).toBe(200);
    expect((await person.get("/me")).status).toBe(200);
    await harness.browser().post("/auth/sign-in/email", { email: "tia@twofactor.test", password: "wrong password here" });
    const { rows } = await harness.owner.query(
      "select action from audit_events where target = 'tia@twofactor.test' and action like 'auth.%' order by id desc limit 2");
    expect(rows.map((row) => row.action)).toEqual(["auth.sign_in_failed", "auth.signed_in"]);
  });

  it("pauses one account after repeated wrong passwords, whatever address they come from", async () => {
    await harness.openWorkspace(platform, "guess");
    const attempt = (password: string, i: number, email = "owner@guess.test") =>
      harness.browser().send("POST", "/auth/sign-in/email", { email, password }, { "x-forwarded-for": `6.6.6.${i}` });
    for (let i = 0; i < 10; i++) expect((await attempt("wrong password here", i)).status).toBe(401);
    expect((await attempt(PASSWORD, 11)).status).toBe(429);
    expect((await attempt(PASSWORD, 12, " OWNER@guess.test")).status).not.toBe(200);
    expect((await attempt(PASSWORD, 13, "owner@platform.test")).status).toBe(200);
  });

  it("reports invalid input by field and hides unknown routes", async () => {
    const workspace = await harness.openWorkspace(platform, "fields");
    const reply = await workspace.owner.post(`${workspace.at}/teams`, { name: "" });
    expect(reply.status).toBe(422);
    expect(reply.body.fields.name).toBeTruthy();
    expect((await workspace.owner.get("/nothing")).status).toBe(404);
  });
});
