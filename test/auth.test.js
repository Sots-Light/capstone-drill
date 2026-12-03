import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createApplication } from "../src/application.js";
import { signToken } from "../src/lib/token.js";

const TOKEN_SECRET = "build-7-auth-test-secret-is-at-least-32-bytes";

describe("Build 7 authentication and authorization", () => {
  let application;
  let server;
  let baseUrl;
  let adminToken;

  beforeEach(async () => {
    application = createApplication({
      tokenSecret: TOKEN_SECRET,
      ticketTokenSecret: "build-9-auth-test-ticket-token-secret-32-bytes",
    });
    await application.authService.createInitialAdmin("admin@example.test", "admin-password");
    server = application.server;
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    const adminSession = await request("/api/auth/login", {
      method: "POST",
      body: { email: "admin@example.test", password: "admin-password" },
    });
    adminToken = adminSession.body.token;
  });

  afterEach(async () => {
    if (server?.listening) {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  async function request(path, { method = "GET", token, body } = {}) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: text ? JSON.parse(text) : undefined,
    };
  }

  async function createAccount(email, role = "attendee") {
    const response = await request("/api/auth/signup", {
      method: "POST",
      body: { email, password: "password-123", role },
    });
    assert.equal(response.status, 201);
    return response.body;
  }

  it("hashes passwords, signs up attendees, rejects duplicate emails, and logs in", async () => {
    const created = await createAccount("Ada@Example.test");
    assert.equal(created.user.email, "ada@example.test");
    assert.equal(created.user.role, "attendee");
    assert.equal(created.user.status, "active");
    assert.ok(created.token);
    assert.equal(JSON.stringify(created).includes("password"), false);
    assert.equal(JSON.stringify(created).includes("scrypt"), false);
    const storedUser = await application.repository.getUserByEmail("ada@example.test");
    assert.match(storedUser.passwordHash, /^scrypt\$/);
    assert.notEqual(storedUser.passwordHash, "password-123");

    const shortPassword = await request("/api/auth/signup", {
      method: "POST",
      body: { email: "short@example.test", password: "short", role: "attendee" },
    });
    assert.equal(shortPassword.status, 400);
    assert.equal(shortPassword.body.error.code, "VALIDATION");

    const duplicate = await request("/api/auth/signup", {
      method: "POST",
      body: { email: "ADA@example.test", password: "password-123", role: "attendee" },
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error.code, "EMAIL_TAKEN");

    const loggedIn = await request("/api/auth/login", {
      method: "POST",
      body: { email: "ada@example.test", password: "password-123" },
    });
    assert.equal(loggedIn.status, 200);
    assert.equal(loggedIn.body.user.id, created.user.id);
    assert.ok(loggedIn.body.token);
  });

  it("returns identical login errors for unknown accounts and incorrect passwords", async () => {
    await createAccount("known@example.test");
    const wrongPassword = await request("/api/auth/login", {
      method: "POST",
      body: { email: "known@example.test", password: "wrong-password" },
    });
    const unknownEmail = await request("/api/auth/login", {
      method: "POST",
      body: { email: "unknown@example.test", password: "wrong-password" },
    });
    assert.equal(wrongPassword.status, 401);
    assert.deepEqual(wrongPassword.body, unknownEmail.body);
    assert.equal(wrongPassword.body.error.code, "INVALID_CREDENTIALS");
  });

  it("resets an existing admin password without changing the account", async () => {
    const resetAdmin = await application.authService.resetAdminPassword(
      " ADMIN@EXAMPLE.TEST ",
      "new-admin-password",
    );
    assert.equal(resetAdmin.email, "admin@example.test");
    assert.equal(resetAdmin.isAdmin, true);

    const oldPasswordLogin = await request("/api/auth/login", {
      method: "POST",
      body: { email: "admin@example.test", password: "admin-password" },
    });
    const newPasswordLogin = await request("/api/auth/login", {
      method: "POST",
      body: { email: "admin@example.test", password: "new-admin-password" },
    });
    assert.equal(oldPasswordLogin.status, 401);
    assert.equal(newPasswordLogin.status, 200);
    assert.equal(newPasswordLogin.body.user.id, resetAdmin.id);
    assert.equal(newPasswordLogin.body.user.isAdmin, true);

    const storedAdmin = await application.repository.getUserById(resetAdmin.id);
    assert.match(storedAdmin.passwordHash, /^scrypt\$/);
    assert.notEqual(storedAdmin.passwordHash, "new-admin-password");
  });

  it("only resets an existing admin account and validates the replacement password", async () => {
    await createAccount("ordinary-staff@example.test", "attendee");
    await assert.rejects(
      application.authService.resetAdminPassword("missing@example.test", "new-password"),
      { code: "NOT_FOUND" },
    );
    await assert.rejects(
      application.authService.resetAdminPassword("ordinary-staff@example.test", "new-password"),
      { code: "NOT_FOUND" },
    );
    await assert.rejects(
      application.authService.resetAdminPassword("admin@example.test", "short"),
      { code: "VALIDATION" },
    );
  });

  it("rejects missing, invalid, edited, and expired bearer tokens", async () => {
    const attendee = await createAccount("token@example.test");
    const noToken = await request("/api/auth/me");
    const invalidToken = await request("/api/auth/me", { token: "not-a-token" });
    const editedParts = attendee.token.split(".");
    editedParts[2] = `${editedParts[2][0] === "A" ? "B" : "A"}${editedParts[2].slice(1)}`;
    const editedToken = await request("/api/auth/me", { token: editedParts.join(".") });
    const expiredToken = signToken(attendee.user, TOKEN_SECRET, {
      now: Math.floor(Date.now() / 1000) - 30,
      expiresInSeconds: 10,
    });
    const expired = await request("/api/auth/me", { token: expiredToken });
    const unsignedAlgorithm = [
      Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url"),
      Buffer.from(JSON.stringify({ sub: attendee.user.id, role: "attendee", exp: 9999999999 }))
        .toString("base64url"),
      "unsigned",
    ].join(".");
    const rejectedAlgorithm = await request("/api/auth/me", { token: unsignedAlgorithm });

    for (const response of [noToken, invalidToken, editedToken, expired, rejectedAlgorithm]) {
      assert.equal(response.status, 401);
      assert.equal(response.body.error.code, "UNAUTHENTICATED");
    }
  });

  it("requires admin approval for organizers and prevents non-admin staff creation", async () => {
    const organizer = await createAccount("organizer@example.test", "organizer");
    assert.equal(organizer.user.status, "pending");
    const pendingEvent = await request("/api/events", {
      method: "POST",
      token: organizer.token,
      body: {
        title: "Not approved",
        city: "Lagos",
        startsAt: "2030-01-05T16:00:00.000Z",
      },
    });
    assert.equal(pendingEvent.status, 403);

    const publicStaffSignup = await request("/api/auth/signup", {
      method: "POST",
      body: { email: "staff@example.test", password: "password-123", role: "staff" },
    });
    assert.equal(publicStaffSignup.status, 403);

    const nonAdminStaffCreate = await request("/api/admin/staff", {
      method: "POST",
      token: organizer.token,
      body: { email: "staff@example.test", password: "password-123" },
    });
    assert.equal(nonAdminStaffCreate.status, 403);

    const pendingList = await request("/api/admin/organizers", { token: adminToken });
    assert.deepEqual(pendingList.body.map((user) => user.id), [organizer.user.id]);
    const organizerPendingList = await request("/api/admin/organizers", { token: organizer.token });
    assert.equal(organizerPendingList.status, 403);
    const approved = await request(`/api/admin/organizers/${organizer.user.id}/approve`, {
      method: "POST",
      token: adminToken,
    });
    assert.equal(approved.body.status, "active");
    const createdEvent = await request("/api/events", {
      method: "POST",
      token: organizer.token,
      body: {
        title: "Approved Event",
        city: "Lagos",
        startsAt: "2030-01-05T16:00:00.000Z",
      },
    });
    assert.equal(createdEvent.status, 201);

    const rejectedOrganizer = await createAccount("rejected-organizer@example.test", "organizer");
    const rejected = await request(`/api/admin/organizers/${rejectedOrganizer.user.id}/reject`, {
      method: "POST",
      token: adminToken,
    });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.body.status, "rejected");

    const staff = await request("/api/admin/staff", {
      method: "POST",
      token: adminToken,
      body: { email: "door-staff@example.test", password: "staff-password" },
    });
    assert.equal(staff.status, 201);
    assert.equal(staff.body.role, "staff");
    assert.equal(Object.hasOwn(staff.body, "passwordHash"), false);

    const attendee = await createAccount("attendee-role@example.test");
    const attendeeEvent = await request("/api/events", {
      method: "POST",
      token: attendee.token,
      body: {
        title: "Attendee cannot create events",
        city: "Lagos",
        startsAt: "2030-01-05T16:00:00.000Z",
      },
    });
    const staffEvent = await request("/api/events", {
      method: "POST",
      token: (await request("/api/auth/login", {
        method: "POST",
        body: { email: "door-staff@example.test", password: "staff-password" },
      })).body.token,
      body: {
        title: "Staff cannot create events",
        city: "Lagos",
        startsAt: "2030-01-05T16:00:00.000Z",
      },
    });
    assert.equal(attendeeEvent.status, 403);
    assert.equal(staffEvent.status, 403);
  });

  it("limits event changes to the owning organizer and attendee bookings to their owner", async () => {
    const organizerA = await createAccount("organizer-a@example.test", "organizer");
    const organizerB = await createAccount("organizer-b@example.test", "organizer");
    for (const organizer of [organizerA, organizerB]) {
      await request(`/api/admin/organizers/${organizer.user.id}/approve`, {
        method: "POST",
        token: adminToken,
      });
    }

    const event = await request("/api/events", {
      method: "POST",
      token: organizerA.token,
      body: {
        title: "Private ownership test",
        city: "Lagos",
        startsAt: "2030-01-05T16:00:00.000Z",
      },
    });
    const tier = await request(`/api/events/${event.body.id}/tiers`, {
      method: "POST",
      token: organizerA.token,
      body: { name: "General", priceInKobo: 500000, capacity: 3 },
    });
    await request(`/api/events/${event.body.id}/publish`, {
      method: "POST",
      token: organizerA.token,
    });
    const unauthorizedEdit = await request(`/api/events/${event.body.id}/unpublish`, {
      method: "POST",
      token: organizerB.token,
    });
    assert.equal(unauthorizedEdit.status, 403);

    const attendeeA = await createAccount("attendee-a@example.test");
    const attendeeB = await createAccount("attendee-b@example.test");
    const booking = await request("/api/bookings", {
      method: "POST",
      token: attendeeA.token,
      body: {
        tierId: tier.body.id,
        tickets: [{ firstName: "Ada", lastName: "Obi" }],
      },
    });
    const privateRead = await request(`/api/bookings/${booking.body.reference}`, {
      token: attendeeB.token,
    });
    const privateCancel = await request(`/api/bookings/${booking.body.reference}/cancel`, {
      method: "POST",
      token: attendeeB.token,
    });
    const attendeeList = await request("/api/bookings", { token: attendeeB.token });
    assert.equal(privateRead.status, 404);
    assert.equal(privateRead.body.error.code, "NOT_FOUND");
    assert.equal(privateCancel.status, 404);
    assert.deepEqual(attendeeList.body, []);

    const ownBookings = await request("/api/bookings", { token: attendeeA.token });
    assert.equal(ownBookings.body.length, 1);
    assert.equal(ownBookings.body[0].reference, booking.body.reference);
  });
});
