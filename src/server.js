import { pathToFileURL } from "node:url";
import { createApplication } from "./application.js";
import { getConfig } from "./config.js";
import { defaultDatabasePath } from "./db/connection.js";
import { createSqliteRepository } from "./repositories/sqlite.js";

export function startServer(options = {}) {
  const config = getConfig({
    ...process.env,
    ...(options.port === undefined ? {} : { PORT: String(options.port) }),
    ...(options.tokenSecret === undefined ? {} : { TOKEN_SECRET: options.tokenSecret }),
    ...(options.ticketTokenSecret === undefined
      ? {}
      : { TICKET_TOKEN_SECRET: options.ticketTokenSecret }),
  });
  const repository = options.repository
    ?? createSqliteRepository({ filename: defaultDatabasePath });
  const application = createApplication({
    tokenSecret: config.tokenSecret,
    ticketTokenSecret: config.ticketTokenSecret,
    publicDir: options.publicDir,
    paymentGateway: options.paymentGateway,
    repository,
    clock: options.clock,
  });
  const maintenanceTimer = setInterval(() => {
    application.maintenanceService.run().catch((error) => console.error("Build 8 maintenance failed", error));
  }, 30_000);
  maintenanceTimer.unref();
  application.maintenanceService.run().catch((error) => console.error("Build 8 maintenance failed", error));
  application.server.once("close", () => {
    clearInterval(maintenanceTimer);
    repository.close?.();
  });
  application.server.listen(config.port, () => {
    console.log(`Event Ticketing server listening on http://localhost:${config.port}`);
  });
  return application.server;
}

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === invokedPath) {
  startServer();
}
