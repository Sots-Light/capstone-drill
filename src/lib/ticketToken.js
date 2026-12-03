import { createHmac, timingSafeEqual } from "node:crypto";
import { DomainError } from "../domain/errors.js";

function invalidTicket() {
  return new DomainError("INVALID", "Ticket code is invalid for this event");
}

export function requireTicketTokenSecret(secret) {
  if (typeof secret !== "string" || Buffer.byteLength(secret) < 32) {
    throw new TypeError("TICKET_TOKEN_SECRET must contain at least 32 bytes");
  }
}

function signature(payload, secret) {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function signTicketToken(bookingReference, secret, issuedAt = Math.floor(Date.now() / 1000)) {
  requireTicketTokenSecret(secret);
  if (
    typeof bookingReference !== "string"
    || !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(bookingReference)
    || !Number.isSafeInteger(issuedAt)
    || issuedAt < 0
  ) {
    throw new TypeError("Ticket token claims are invalid");
  }

  const payload = Buffer.from(JSON.stringify({ bookingReference, issuedAt })).toString("base64url");
  return `${payload}.${signature(payload, secret)}`;
}

export function verifyTicketToken(token, secret, now = Math.floor(Date.now() / 1000)) {
  requireTicketTokenSecret(secret);
  if (typeof token !== "string" || token.length > 1024 || !Number.isSafeInteger(now)) {
    throw invalidTicket();
  }

  const parts = token.split(".");
  if (parts.length !== 2 || parts.some((part) => !part)) throw invalidTicket();
  const [payload, suppliedSignature] = parts;
  const expected = Buffer.from(signature(payload, secret));
  const supplied = Buffer.from(suppliedSignature);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw invalidTicket();
  }

  let claims;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    throw invalidTicket();
  }

  if (
    !claims
    || Object.keys(claims).length !== 2
    || typeof claims.bookingReference !== "string"
    || !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(claims.bookingReference)
    || !Number.isSafeInteger(claims.issuedAt)
    || claims.issuedAt < 0
    || claims.issuedAt > now + 60
  ) {
    throw invalidTicket();
  }

  return claims;
}
