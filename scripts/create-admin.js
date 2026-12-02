import { getConfig } from "../src/config.js";
import { defaultDatabasePath } from "../src/db/connection.js";
import { createSqliteRepository } from "../src/repositories/sqlite.js";
import { createAuthService } from "../src/services/authService.js";

const config = getConfig();
const email = process.env.ADMIN_EMAIL;
const password = process.env.ADMIN_PASSWORD;
if (!email || !password) {
  throw new Error("Set ADMIN_EMAIL and ADMIN_PASSWORD before creating the first admin account");
}

const repository = createSqliteRepository({ filename: defaultDatabasePath });
try {
  const authService = createAuthService(repository, config.tokenSecret);
  const admin = await authService.createInitialAdmin(email, password);
  console.log(`Created admin account for ${admin.email}`);
} finally {
  repository.close();
}
