import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { toNodeHandler } from "better-auth/node";
import { json, type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { AppModule } from "./app.module.js";
import { CONFIG, type Config } from "./common/config.js";
import { burstLimit, sameOriginOnly } from "./common/http-protection.js";
import { requestContext } from "./common/request-context.js";
import { AUTH, type Auth } from "./identity/auth.js";

/** The order matters: identify, protect, authenticate, and only then read the body. */
export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    logger: process.env.NODE_ENV === "test" ? false : ["error", "warn"],
  });
  const config = app.get<Config>(CONFIG);
  app.set("trust proxy", config.TRUSTED_PROXIES);
  app.set("query parser", "simple");
  app.use(helmet());
  app.use(requestContext);
  if (config.NODE_ENV !== "test") app.use(burstLimit({ windowMs: 60_000, max: 600 }));
  app.use(sameOriginOnly(config.WEB_URL));

  const auth = toNodeHandler(app.get<Auth>(AUTH));
  app.use("/api/auth", (request: Request, response: Response, next: NextFunction) => {
    // Better Auth reads headers, so give it the address and ID that Express has verified.
    request.headers["x-forwarded-for"] = request.ip;
    request.headers["x-request-id"] = request.requestId;
    auth(request, response).catch(next);
  });
  app.use(json({ limit: "100kb" }));
  app.setGlobalPrefix("api");
  app.enableShutdownHooks();
  return app;
}
