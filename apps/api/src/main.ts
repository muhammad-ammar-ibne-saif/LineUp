import { CONFIG, type Config } from "./common/config.js";
import { logger } from "./common/logger.js";
import { createApp } from "./create-app.js";

/** Not awaited at the top of the file: serverless hosts load this file fully before they let it listen. */
async function bootstrap(): Promise<void> {
  const app = await createApp();
  const { API_PORT } = app.get<Config>(CONFIG);
  await app.listen(API_PORT);
  logger.info({ port: API_PORT }, "API is listening");
}

bootstrap().catch((error: unknown) => {
  logger.fatal({ err: error }, "API could not start");
  process.exit(1);
});
