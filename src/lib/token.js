import { createHmac, timingSafeEqual } from "node:crypto";
import { DomainError } from "../domain/errors.js";

const TOKEN_LIFETIME_SECONDS = 60 * 60;

function requireSecret(secret) {
  if (typeof secret !== "string" || Buffer.byteLength(secret) < 32) {
    throw new TypeError("TOKEN_SECRET must contain at least 32 bytes");
  }
}

function encodeJson(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function signature(input, secret) {
  return createHmac("sha256", secret).update(input).digest("base64url");
}

function unauthenticated() {
  return new DomainError("UNAUTHENTICATED", "A valid bearer token is required");
}

export function signToken(user, secret, {
  now = Math.floor(Date.now() / 1000),
  expiresInSeconds = TOKEN_LIFETIME_SECONDS,
} = {}) {
  requireSecret(secret);
  if (
    !user
    || typeof user.id !== "string"
    || !["attendee", "organizer", "staff"].includes(user.role)
    || !Number.isSafeInteger(now)
    || !Number.isSafeInteger(expiresInSeconds)
    || expiresInSeconds < 1
  ) {
    throw new TypeError("Token claims or expiry are invalid");
  }

  const header = encodeJson({ alg: "HS256", typ: "JWT" });
  const payload = encodeJson({
    sub: user.id,
    role: user.role,
    isAdmin: user.isAdmin === true,
    iat: now,
    exp: now + expiresInSeconds,
  });
  const input = `${header}.${payload}`;
  return `${input}.${signature(input, secret)}`;
}

export function verifyToken(token, secret, { now = Math.floor(Date.now() / 1000) } = {}) {
  requireSecret(secret);
  if (typeof token !== "string") throw unauthenticated();

  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => !part)) throw unauthenticated();
  const [encodedHeader, encodedPayload, suppliedSignature] = parts;

  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(encodedHeader, "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
  } catch {
    throw unauthenticated();
  }

  if (!header || header.alg !== "HS256" || header.typ !== "JWT") {
    throw unauthenticated();
  }
  const expectedSignature = Buffer.from(
    signature(`${encodedHeader}.${encodedPayload}`, secret),
  );
  const actualSignature = Buffer.from(suppliedSignature);
  if (
    actualSignature.length !== expectedSignature.length
    || !timingSafeEqual(actualSignature, expectedSignature)
  ) {
    throw unauthenticated();
  }
  if (
    !payload
    || typeof payload.sub !== "string"
    || !["attendee", "organizer", "staff"].includes(payload.role)
    || !Number.isSafeInteger(payload.exp)
    || payload.exp <= now
  ) {
    throw unauthenticated();
  }
  return {
    id: payload.sub,
    role: payload.role,
    isAdmin: payload.isAdmin === true,
    expiresAt: payload.exp,
  };
}
