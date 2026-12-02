import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const schemaPath = fileURLToPath(new URL("./schema.sql", import.meta.url));
const defaultDatabasePath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../data/capstone.sqlite",
);

export function openDatabase(filename = defaultDatabasePath) {
  const databasePath = filename === ":memory:" ? filename : resolve(filename);
  if (databasePath !== ":memory:") mkdirSync(dirname(databasePath), { recursive: true });

  const database = new DatabaseSync(databasePath);
  database.exec("PRAGMA foreign_keys = ON");
  database.exec(readFileSync(schemaPath, "utf8"));
  const userColumns = new Set(
    database.prepare("PRAGMA table_info(users)").all().map((column) => column.name),
  );
  const migrations = [
    ["email", "TEXT"],
    ["password_hash", "TEXT"],
    ["role", "TEXT NOT NULL DEFAULT 'attendee'"],
    ["status", "TEXT NOT NULL DEFAULT 'active'"],
    ["is_admin", "INTEGER NOT NULL DEFAULT 0"],
  ];
  for (const [name, definition] of migrations) {
    if (!userColumns.has(name)) {
      database.exec(`ALTER TABLE users ADD COLUMN ${name} ${definition}`);
    }
  }
  database.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique_idx
    ON users (lower(email)) WHERE email IS NOT NULL
  `);
  return database;
}

export { defaultDatabasePath };
