# LineUp

Multi-tenant software for call centers. `apps/web` is the Next.js interface, `apps/api` the NestJS API with its PostgreSQL schema, and `packages/contracts` the validation rules and types they share.

## Run it

Needs Node 24 and pnpm. PostgreSQL is installed with the packages.

1. `pnpm install`
2. Copy `apps/api/.env.example` to `apps/api/.env` and set `AUTH_SECRET`.
3. `pnpm db:local`, and leave it running.
4. In a second terminal: `pnpm db:migrate`
5. Create the first platform owner, once. Set `BOOTSTRAP_EMAIL`, `BOOTSTRAP_NAME` and `BOOTSTRAP_PASSWORD` in that terminal, then run `pnpm db:bootstrap`.
6. `pnpm dev`, then open http://localhost:3000.

After pulling new code, run `pnpm install` and `pnpm db:migrate` again.

Without `SMTP_URL`, emails (with their invitation links) are printed in the API log. Tests need step 3 running: `pnpm test`.

## Rules that keep tenants apart

- Every API route declares who may use it (`access.guard.ts`). A route without a rule is refused.
- Queries run through `database.tenant()` or `database.platform()`. The API login has no table access outside them.
- A new table with a `tenant_id` needs `tenantIsolation()` in its schema and grants in its migration. A test fails if the first is missing.
- Sensitive changes call `recordAudit` in the same transaction.
- Every lead query uses `visibleLeads()`, and every lead change starts with `lockLead()` (`lead-access.ts`).
- Code that changes who owns a lead calls `lockAssignment()` before locking any lead.
- Money is stored in whole cents or pence. Totals and balances are calculated, never stored.

## Call rules

`evaluateCall()` in `apps/api/src/calls` decides every call. It is a pure function: `readFacts()` gathers what it needs, and `CallsService.start()` is the only way to begin a call. It saves each decision with the rule, consent and registry check behind it. A phone provider added later must go through `start()` too.

- Anything unknown blocks the call. All timezones a number could be in must be open.
- Legal limits are dated rows published from the control center. They are never edited.
- Rules, consent and decisions are append-only tables.
- The starting limits are not legal advice. A telemarketing lawyer must approve them before live calls.

## Imports

PostgreSQL is the queue. `ImportRunner` inside the API takes one import at a time and commits it in batches, so a restart continues at the next row and several API instances can run together. Files are parsed in a separate thread with a memory limit and are never written to disk.

## Vercel

`vercel.json` runs the web app and the API as two services in one project, with `/api` going to the API.

- `WEB_URL`: the site's own https address
- `DATABASE_URL`: the restricted login, over a direct (not pooled) connection
- `AUTH_SECRET`, `MAIL_FROM` and `SMTP_URL`. Without `SMTP_URL` the site runs, but invitations and password resets are not delivered.

Set them for Production only, so previews never touch live data. Never give `DATABASE_OWNER_URL` to Vercel. Keep it with `DATABASE_URL` in `apps/api/.env.live`, which git ignores, and use it from your own machine:

```sh
pnpm --filter @callcenter/api exec tsx --env-file=.env.live scripts/migrate.ts
```

Run this before deploying code that needs new tables. `scripts/bootstrap.ts` creates the first platform owner the same way.

## Production

- Set `API_URL` for the web app. Keep the API private; only the web app should reach it.
- Put a load balancer or CDN in front of the web app that adds the visitor's address, and set `TRUSTED_PROXIES` to match. Without it, visitors can fake their address.
- Give the running API only `DATABASE_URL`. `DATABASE_OWNER_URL` is for migrations.
