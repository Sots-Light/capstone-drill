import { getConfig } from "../src/config.js";
import { defaultDatabasePath } from "../src/db/connection.js";
import { createSqliteRepository } from "../src/repositories/sqlite.js";
import { createAuthService } from "../src/services/authService.js";

const config = getConfig();
const email = process.env.ADMIN_EMAIL;
const password = process.env.ADMIN_PASSWORD;
if (!email || !password) {
  throw new Error("Set ADMIN_EMAIL and ADMIN_PASSWORD before resetting the admin password");
}

const repository = createSqliteRepository({ filename: defaultDatabasePath });
try {
  const authService = createAuthService(repository, config.tokenSecret);
  const admin = await authService.resetAdminPassword(email, password);
  console.log(`Updated password for admin account ${admin.email}`);
} finally {
  repository.close();
}
