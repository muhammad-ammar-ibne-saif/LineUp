import { pino } from "pino";

export const logger = pino({
  level: process.env.NODE_ENV === "test" ? "error" : "info",
  base: { service: "api" },
  redact: ["password", "token", "*.password", "*.token"],
});
