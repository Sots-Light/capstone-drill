import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { signTicketToken, verifyTicketToken } from "../src/lib/ticketToken.js";
import { createRateLimiter } from "../src/lib/rateLimit.js";

const TICKET_SECRET = "build-9-ticket-token-unit-test-secret-32-bytes";

describe("Build 9 ticket token", () => {
  it("signs only a booking reference and issue time", () => {
    const token = signTicketToken("ABCD-1234", TICKET_SECRET, 1_800_000_000);
    const [encodedPayload] = token.split(".");
    const payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));

    assert.deepEqual(payload, {
      bookingReference: "ABCD-1234",
      issuedAt: 1_800_000_000,
    });
    assert.deepEqual(verifyTicketToken(token, TICKET_SECRET, 1_800_000_000), payload);
    assert.equal(token.includes("Ada"), false);
    assert.equal(token.includes("email"), false);
  });

  it("rejects edited, malformed, and future-issued codes", () => {
    const token = signTicketToken("ABCD-1234", TICKET_SECRET, 1_800_000_000);
    const [payload, signature] = token.split(".");
    const edited = `${payload}.${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`;

    assert.throws(() => verifyTicketToken(edited, TICKET_SECRET, 1_800_000_000), {
      code: "INVALID",
    });
    assert.throws(() => verifyTicketToken("not-a-ticket", TICKET_SECRET), { code: "INVALID" });
    assert.throws(
      () => verifyTicketToken(
        signTicketToken("ABCD-1234", TICKET_SECRET, 1_800_000_100),
        TICKET_SECRET,
        1_800_000_000,
      ),
      { code: "INVALID" },
    );
  });

  it("requires a signing secret", () => {
    assert.throws(() => signTicketToken("ABCD-1234", undefined), /TICKET_TOKEN_SECRET/);
    assert.throws(
      () => signTicketToken("ABCD-1234", "short"),
      /TICKET_TOKEN_SECRET/,
    );
  });
});

describe("Per-IP rate limiter", () => {
  it("blocks attempts after the limit and resets at the window boundary", () => {
    let currentTime = 100;
    const limiter = createRateLimiter({
      limit: 2,
      windowMilliseconds: 1_000,
      now: () => currentTime,
    });

    limiter.consume("192.0.2.1");
    limiter.consume("192.0.2.1");
    assert.throws(() => limiter.consume("192.0.2.1"), { code: "RATE_LIMITED" });
    limiter.consume("192.0.2.2");
    currentTime = 1_100;
    limiter.consume("192.0.2.1");
  });
});
