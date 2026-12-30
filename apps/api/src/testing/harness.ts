import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { hashPassword } from "better-auth/crypto";
import pg from "pg";
import type { CreateTenant, MemberDirectory, PlatformRole, SavePlan } from "@callcenter/contracts";
import { Mailer, type Mail } from "../mail/mailer.js";
import { TEMPLATE } from "./global-setup.js";
import { totp } from "./totp.js";

export const PASSWORD = "correct horse battery";
export const WEB = "http://localhost:3000";

export interface Reply<T = any> {
  status: number;
  body: T;
}

/** A browser: keeps cookies and sends the Origin header. */
export class Browser {
  private readonly cookies = new Map<string, string>();
  constructor(private readonly base: string) {}

  async send<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply<T>> {
    const isFile = body instanceof Uint8Array;
    const response = await fetch(`${this.base}/api${path}`, {
      method,
      headers: {
        origin: WEB,
        cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
        ...(body === undefined ? {} : { "content-type": isFile ? "application/octet-stream" : "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : isFile ? (body as BodyInit) : JSON.stringify(body),
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const at = pair!.indexOf("=");
      const value = pair!.slice(at + 1);
      if (!value || /max-age=0/i.test(line)) this.cookies.delete(pair!.slice(0, at));
      else this.cookies.set(pair!.slice(0, at), value);
    }
    const text = await response.text();
    const isJson = response.headers.get("content-type")?.includes("json");
    return { status: response.status, body: text ? (isJson ? JSON.parse(text) : text) : null } as Reply<T>;
  }

  get = <T = any>(path: string) => this.send<T>("GET", path);
  post = <T = any>(path: string, body: unknown = {}) => this.send<T>("POST", path, body);
  put = <T = any>(path: string, body: unknown) => this.send<T>("PUT", path, body);
  patch = <T = any>(path: string, body: unknown) => this.send<T>("PATCH", path, body);
  delete = <T = any>(path: string) => this.send<T>("DELETE", path);

  signIn(email: string) {
    return this.post("/auth/sign-in/email", { email, password: PASSWORD });
  }

  /** Turns on two-factor and returns the address an authenticator app would scan. */
  async enableTwoFactor(): Promise<string> {
    const started = await this.post<{ totpURI: string }>("/auth/two-factor/enable", { password: PASSWORD });
    if (started.status !== 200) throw new Error(JSON.stringify(started));
    const verified = await this.post("/auth/two-factor/verify-totp", { code: totp(started.body.totpURI) });
    if (verified.status !== 200) throw new Error(JSON.stringify(verified));
    return started.body.totpURI;
  }
}

export async function startHarness() {
  const name = `callcenter_test_${randomBytes(6).toString("hex")}`;
  const ownerUrl = new URL(process.env.DATABASE_OWNER_URL!);
  const apiUrl = new URL(process.env.DATABASE_URL!);
  const admin = new pg.Client({ connectionString: ownerUrl.href });
  await admin.connect();
  // Copies of one template must be made one at a time.
  await admin.query("select pg_advisory_lock(727101)");
  await admin.query(`create database ${name} template ${TEMPLATE}`);
  await admin.end();
  ownerUrl.pathname = apiUrl.pathname = `/${name}`;

  Object.assign(process.env, {
    NODE_ENV: "test",
    WEB_URL: WEB,
    DATABASE_URL: apiUrl.href,
    DATABASE_POOL_SIZE: "5",
    AUTH_SECRET: randomBytes(32).toString("hex"),
    SMTP_URL: "",
    MAIL_FROM: "test@callcenter.localhost",
  });
  const { createApp } = await import("../create-app.js");
  const app = await createApp();
  const inbox: Mail[] = [];
  app.get(Mailer).send = async (mail) => (inbox.push(mail), true);
  await app.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

  const owner = new pg.Pool({ connectionString: ownerUrl.href, max: 2 });
  const api = new pg.Pool({ connectionString: apiUrl.href, max: 2 });
  const browser = () => new Browser(base);

  const linkFor = (email: string) =>
    /\/invite\/([\w-]{43})/.exec(inbox.findLast((mail) => mail.to === email)?.text ?? "")![1]!;

  async function createAdmin(role: PlatformRole, email = `${role}@platform.test`) {
    const { rows } = await owner.query("insert into users (name, email, email_verified) values ($1, $2, true) returning id", [
      `Platform ${role}`,
      email,
    ]);
    await owner.query("insert into accounts (user_id, account_id, provider_id, password) values ($1::uuid, $1::text, 'credential', $2)", [
      rows[0].id,
      await hashPassword(PASSWORD),
    ]);
    await owner.query("insert into platform_admins (user_id, role) values ($1, $2)", [rows[0].id, role]);
    const session = browser();
    const signedIn = await session.signIn(email);
    if (signedIn.status !== 200) throw new Error(JSON.stringify(signedIn));
    return session;
  }

  /** Accepts an emailed invitation as a new person and signs in. */
  async function accept(email: string, name = "New Person") {
    const session = browser();
    const token = linkFor(email);
    const joined = await session.post(`/invitations/${token}/register`, { name, password: PASSWORD });
    if (joined.status !== 201) throw new Error(JSON.stringify(joined));
    const signedIn = await session.signIn(email);
    if (signedIn.status !== 200) throw new Error(JSON.stringify(signedIn));
    return session;
  }

  const plan = (values: Partial<SavePlan> = {}): SavePlan => ({
    name: `Plan ${randomBytes(3).toString("hex")}`,
    currency: "USD",
    baseMinor: 10_000,
    seatMinor: 2_500,
    maxSeats: 50,
    isActive: true,
    features: ["lead_management"],
    ...values,
  });

  /** Opens calling around the clock, so tests do not depend on when they run. */
  async function callAnytime() {
    await owner.query(`with added as (
        insert into call_rules (market, effective_from, registry_valid_days, note, created_by_name)
        select m, now() - interval '1 minute', 31, 'For tests', 'Tests' from unnest(array['US', 'GB', 'CA']) m returning id)
      insert into call_rule_hours select id, d, 0, 1440 from added, unnest(array['weekday', 'saturday', 'sunday']) d`);
  }
  const allDay = { opens: 0, closes: 1440 };
  const anytime = { hours: { weekday: allDay, saturday: allDay, sunday: allDay }, maxCallsPerDay: 3 };

  /** An approved call center with an owner who has two-factor on. */
  async function openWorkspace(platform: Browser, slug: string, values: Partial<CreateTenant> = {}) {
    const planId = values.planId ?? (await platform.post("/platform/plans", plan())).body.id;
    const ownerEmail = `owner@${slug}.test`;
    const created = await platform.post("/platform/tenants", {
      name: `${slug} Ltd`,
      slug,
      market: "US",
      timezone: "America/New_York",
      planId,
      seats: 10,
      ownerName: "Olive Owner",
      ownerEmail,
      ...values,
    });
    if (created.status !== 201) throw new Error(JSON.stringify(created));
    const id: string = created.body.id;
    await platform.put(`/platform/tenants/${id}/status`, { status: "active", reason: "Checked and approved" });
    const session = await accept(ownerEmail, "Olive Owner");
    await session.enableTwoFactor();
    const at = `/workspaces/${slug}`;

    const directory = async () => (await session.get<MemberDirectory>(`${at}/members`)).body;
    const roleId = async (key: string) => (await directory()).roles.find((role) => role.key === key)!.id;
    async function hire(role: string, email: string) {
      const invited = await session.post(`${at}/invitations`, {
        name: "Team Member",
        email,
        roleId: await roleId(role),
        teamId: null,
      });
      if (invited.status !== 201) throw new Error(JSON.stringify(invited));
      const member = await accept(email);
      await member.enableTwoFactor();
      return member;
    }
    const memberId = async (email: string) => (await directory()).members.find((member) => member.email === email)!.id;
    return { id, slug, at, planId, owner: session, directory, roleId, memberId, hire };
  }

  return {
    owner,
    api,
    inbox,
    browser,
    linkFor,
    createAdmin,
    callAnytime,
    anytime,
    accept,
    plan,
    openWorkspace,
    async stop() {
      await app.close();
      await Promise.all([owner.end(), api.end()]);
    },
  };
}

export type Harness = Awaited<ReturnType<typeof startHarness>>;
