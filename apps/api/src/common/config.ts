import { z } from "zod";

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("production"),
    // Not PORT: tools that start the web app set that for every process, and the two would collide.
    API_PORT: z.coerce.number().int().default(4000),
    WEB_URL: z.url().transform((value) => new URL(value).origin),
    DATABASE_URL: z.string().startsWith("postgres"),
    DATABASE_POOL_SIZE: z.coerce.number().int().min(1).max(100).default(10),
    AUTH_SECRET: z.string().min(32),
    SMTP_URL: z.string().optional().transform((value) => value || undefined),
    MAIL_FROM: z.string().min(3),
    TRUSTED_PROXIES: z.coerce.number().int().min(0).max(5).default(1),
  })
  .refine((env) => env.NODE_ENV !== "production" || env.WEB_URL.startsWith("https://"), {
    path: ["WEB_URL"],
    message: "must use https in production",
  })
  .refine((env) => env.NODE_ENV !== "production" || env.SMTP_URL, {
    path: ["SMTP_URL"],
    message: "is required in production",
  });

export type Config = z.infer<typeof schema>;
export const CONFIG = Symbol("CONFIG");

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  // Names only: values may be secrets.
  const problems = result.error.issues.map((issue) => `  ${issue.path.join(".")}: ${issue.message}`);
  throw new Error(`Invalid environment\n${problems.join("\n")}`);
}
