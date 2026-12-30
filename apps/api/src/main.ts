import { createApp } from "./app.js";
import { CONFIG, type Config } from "./common/config.js";
import { logger } from "./common/logger.js";

const app = await createApp();
const { PORT } = app.get<Config>(CONFIG);
await app.listen(PORT);
logger.info({ port: PORT }, "API is listening");
