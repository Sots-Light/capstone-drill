import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApplication } from "../src/application.js";
import { createSqliteRepository } from "../src/repositories/sqlite.js";

const port = Number(process.env.BUILD8_DEMO_PORT ?? 3010);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new TypeError("BUILD8_DEMO_PORT must be a valid TCP port");
}

const temporaryDirectory = await mkdtemp(path.join(tmpdir(), "capstone-build8-demo-"));
const repository = createSqliteRepository({
  filename: path.join(temporaryDirectory, "build8-demo.sqlite"),
});
const adminEmail = "admin@build8-demo.test";
const adminPassword = randomBytes(18).toString("base64url");
const application = createApplication({
  repository,
  tokenSecret: randomBytes(32).toString("hex"),
  ticketTokenSecret: randomBytes(32).toString("hex"),
});
let maintenanceTimer;

async function cleanUp() {
  clearInterval(maintenanceTimer);
  repository.close();
  await rm(temporaryDirectory, { recursive: true, force: true });
}

try {
  await application.authService.createInitialAdmin(adminEmail, adminPassword);
  await new Promise((resolve, reject) => {
    application.server.once("error", reject);
    application.server.listen(port, "127.0.0.1", resolve);
  });
} catch (error) {
  await cleanUp();
  throw error;
}

maintenanceTimer = setInterval(() => {
  application.maintenanceService.run().catch((error) => {
    console.error("Build 8 demo maintenance failed", error);
  });
}, 30_000);
maintenanceTimer.unref();
application.maintenanceService.run().catch((error) => {
  console.error("Build 8 demo maintenance failed", error);
});
application.server.once("close", () => {
  cleanUp().catch((error) => console.error("Could not remove temporary Build 8 data", error));
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    application.server.close();
  });
}

console.log(`Isolated Build 8 demo: http://127.0.0.1:${port}`);
console.log(`Temporary database: ${path.join(temporaryDirectory, "build8-demo.sqlite")}`);
console.log(`Demo admin email: ${adminEmail}`);
console.log(`Demo admin password: ${adminPassword}`);
console.log("Press Ctrl+C to stop the server and delete its temporary database.");
