import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createApplication } from "../src/application.js";
import { signToken } from "../src/lib/token.js";
import { createSqliteRepository } from "../src/repositories/sqlite.js";

const TOKEN_SECRET = "build-9-checkin-login-test-secret-32-bytes";
const TICKET_SECRET = "build-9-checkin-qr-test-secret-is-different-32-bytes";

describe("Build 9 staff check-in", () => {
  let application;
  let repository;
  let server;
  let baseUrl;
  let attendee;
  let staff;
  let event;
  let tier;

  afterEach(async () => {
    if (server?.listening) {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
    repository?.close();
    server = undefined;
    repository = undefined;
  });

  async function startFixture() {
    repository = createSqliteRepository({ filename: ":memory:" });
    application = createApplication({
      repository,
      tokenSecret: TOKEN_SECRET,
      ticketTokenSecret: TICKET_SECRET,
    });
    const createdAt = new Date().toISOString();
    attendee = {
      id: "attendee-1",
      email: "attendee@example.test",
      passwordHash: "test-hash",
      role: "attendee",
      status: "active",
      isAdmin: false,
      createdAt,
    };
    staff = {
      id: "staff-1",
      email: "staff@example.test",
      passwordHash: "test-hash",
      role: "staff",
      status: "active",
      isAdmin: false,
      createdAt,
    };
    const organizer = {
      id: "organizer-1",
      email: "organizer@example.test",
      passwordHash: "test-hash",
      role: "organizer",
      status: "active",
      isAdmin: false,
      createdAt,
    };
    await repository.saveUser(attendee);
    await repository.saveUser(staff);
    await repository.saveUser(organizer);
    event = {
      id: "event-1",
      organizerId: organizer.id,
      title: "Test Event",
      city: "Lagos",
      venue: "Hall",
      startsAt: "2030-01-01T10:00:00.000Z",
      status: "published",
    };
    await repository.saveEvent(event);
    tier = {
      id: "tier-1",
      eventId: event.id,
      name: "General",
      priceInKobo: 500_000,
      capacity: 10,
      sold: 0,
    };
    await repository.saveTier(tier);

    server = application.server;
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  }

  async function createPaidBooking(ticketCount = 1) {
    const booking = await application.bookingService.createBooking(attendee.id, {
      tierId: tier.id,
      tickets: Array.from({ length: ticketCount }, (_, index) => ({
        firstName: `Ticket${index + 1}`,
        lastName: "Holder",
      })),
    });
    return application.bookingService.payForBooking(attendee.id, booking.reference);
  }

  async function postCheckin(code, eventId = event.id, role = staff) {
    const response = await fetch(`${baseUrl}/api/checkin`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${signToken(role, TOKEN_SECRET)}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ code, eventId }),
    });
    return { status: response.status, body: await response.json() };
  }

  it("returns a signed QR code for a paid booking without including personal data", async () => {
    await startFixture();
    const page = await fetch(`${baseUrl}/checkin.html`);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("x-content-type-options"), "nosniff");
    assert.match(await page.text(), /Use camera/);
    const booking = await createPaidBooking(2);
    const response = await fetch(`${baseUrl}/api/bookings`, {
      headers: { authorization: `Bearer ${signToken(attendee, TOKEN_SECRET)}` },
    });
    const [listedBooking] = await response.json();
    const [encodedPayload] = listedBooking.checkinCode.split(".");
    const payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));

    assert.equal(response.status, 200);
    assert.equal(listedBooking.reference, booking.reference);
    assert.deepEqual(Object.keys(payload).sort(), ["bookingReference", "issuedAt"]);
    assert.equal(payload.bookingReference, booking.reference);
    assert.equal(JSON.stringify(payload).includes("Ticket1"), false);
    assert.equal(JSON.stringify(payload).includes(attendee.email), false);
  });

  it("admits a paid booking once and reports the original time on a duplicate scan", async () => {
    await startFixture();
    const booking = await createPaidBooking();
    const code = application.checkinService.createCode(booking.reference);

    const admitted = await postCheckin(code);
    assert.equal(admitted.status, 200);
    assert.equal(admitted.body.status, "checked_in");
    assert.equal(admitted.body.bookingReference, booking.reference);
    assert.equal(admitted.body.eventTitle, event.title);
    assert.ok(admitted.body.checkedInAt);

    const duplicate = await postCheckin(code);
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error.code, "DUPLICATE_SCAN");
    assert.match(duplicate.body.error.message, new RegExp(admitted.body.checkedInAt));
    const savedBooking = await repository.getBookingByReference(booking.reference);
    assert.equal(savedBooking.status, "checked_in");
    assert.equal(savedBooking.checkedInAt, admitted.body.checkedInAt);
  });

  it("rejects edited codes, wrong roles, wrong events, and cancelled or refunded bookings", async () => {
    await startFixture();
    const paidBooking = await createPaidBooking();
    const validCode = application.checkinService.createCode(paidBooking.reference);
    const editedCode = `${validCode.slice(0, -1)}${validCode.endsWith("A") ? "B" : "A"}`;

    assert.equal((await postCheckin(editedCode)).body.error.code, "INVALID");
    assert.equal(
      (await postCheckin(validCode, event.id, attendee)).body.error.code,
      "FORBIDDEN",
    );
    assert.equal((await postCheckin(validCode, "another-event")).body.error.code, "INVALID");

    const cancelled = await application.bookingService.createBooking(attendee.id, {
      tierId: tier.id,
      tickets: [{ firstName: "Cancelled", lastName: "Holder" }],
    });
    await application.bookingService.cancelBooking(attendee.id, cancelled.reference);
    const cancelledCode = application.checkinService.createCode(cancelled.reference);
    assert.equal((await postCheckin(cancelledCode)).body.error.code, "INVALID");

    const refunded = await createPaidBooking();
    await application.bookingService.refundTicket(
      attendee.id,
      refunded.reference,
      refunded.tickets[0].id,
    );
    const refundedCode = application.checkinService.createCode(refunded.reference);
    assert.equal((await postCheckin(refundedCode)).body.error.code, "INVALID");
  });

  it("admits exactly one of two simultaneous scans", async () => {
    await startFixture();
    const booking = await createPaidBooking();
    const code = application.checkinService.createCode(booking.reference);

    const attempts = await Promise.all([postCheckin(code), postCheckin(code)]);
    assert.deepEqual(attempts.map(({ status }) => status).sort(), [200, 409]);
    assert.equal(
      attempts.filter(({ body }) => body.status === "checked_in").length,
      1,
    );
  });

  it("limits login attempts per client IP", async () => {
    await startFixture();
    const attempts = [];
    for (let index = 0; index < 11; index += 1) {
      attempts.push(fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "missing@example.test", password: "wrong-password" }),
      }));
    }
    const responses = await Promise.all(attempts);
    assert.equal(responses.filter((response) => response.status === 401).length, 10);
    assert.equal(responses[10].status, 429);
    assert.equal((await responses[10].json()).error.code, "RATE_LIMITED");
  });

  it("limits check-in attempts per client IP", async () => {
    await startFixture();
    const booking = await createPaidBooking();
    const code = application.checkinService.createCode(booking.reference);
    const attempts = await Promise.all(
      Array.from({ length: 31 }, () => postCheckin(code)),
    );

    assert.equal(attempts.filter(({ status }) => status === 429).length, 1);
    assert.equal(
      attempts.filter(({ body }) => body.error?.code === "RATE_LIMITED").length,
      1,
    );
  });
});
