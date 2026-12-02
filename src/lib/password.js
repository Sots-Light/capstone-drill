import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);
const SALT_BYTES = 16;
const KEY_BYTES = 64;

export async function hashPassword(password) {
  const salt = randomBytes(SALT_BYTES);
  const key = await scrypt(password, salt, KEY_BYTES);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password, storedHash) {
  let salt = Buffer.alloc(SALT_BYTES);
  let expectedKey;
  if (typeof storedHash === "string") {
    const [algorithm, saltText, keyText, extra] = storedHash.split("$");
    if (algorithm === "scrypt" && saltText && keyText && extra === undefined) {
      try {
        const decodedSalt = Buffer.from(saltText, "base64");
        const decodedKey = Buffer.from(keyText, "base64");
        if (decodedSalt.length === SALT_BYTES && decodedKey.length === KEY_BYTES) {
          salt = decodedSalt;
          expectedKey = decodedKey;
        }
      } catch {
        expectedKey = undefined;
      }
    }
  }

  const actualKey = await scrypt(password, salt, KEY_BYTES);
  if (!expectedKey) return false;
  return timingSafeEqual(actualKey, expectedKey);
}
