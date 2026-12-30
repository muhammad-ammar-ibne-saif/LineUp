import { createApp } from "./create-app.js";
import { CONFIG, type Config } from "./common/config.js";
import { logger } from "./common/logger.js";

const app = await createApp();
const { API_PORT } = app.get<Config>(CONFIG);
await app.listen(API_PORT);
logger.info({ port: API_PORT }, "API is listening");
