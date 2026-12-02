import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createSqliteRepository } from "../src/repositories/sqlite.js";
import { createEventService } from "../src/services/eventService.js";
import { createBookingService } from "../src/services/bookingService.js";
import { createMockPaymentGateway } from "../src/lib/mockPaymentGateway.js";
import { createClock } from "../src/lib/clock.js";
import { createWaitlistService } from "../src/services/waitlistService.js";
import { createMaintenanceService } from "../src/services/maintenanceService.js";

describe("SQLite repository", () => {
  let temporaryDirectory;
  let repository;

  afterEach(async () => {
    repository?.close();
    if (temporaryDirectory) {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("persists events, bookings, ticket IDs, and partial refunds after reopening the database", async () => {
    temporaryDirectory = await mkdtemp(path.join(tmpdir(), "capstone-sqlite-test-"));
    const filename = path.join(temporaryDirectory, "test.sqlite");
    repository = createSqliteRepository({ filename });
    const eventService = createEventService(repository);
    const bookingService = createBookingService(repository, createMockPaymentGateway());

    const event = await eventService.createEvent("organizer-1", {
      title: "Persistent Event",
      city: "Lagos",
      venue: "Test Hall",
      startsAt: "2030-01-05T16:00:00.000Z",
    });
    const tier = await eventService.addTier("organizer-1", event.id, {
      name: "General",
      priceInKobo: 500000,
      capacity: 3,
    });
    await eventService.publishEvent("organizer-1", event.id);
    const booking = await bookingService.createBooking("attendee-1", {
      tierId: tier.id,
      tickets: [
        { firstName: "Ada", lastName: "Obi" },
        { firstName: "Tunde", lastName: "Bello" },
        { firstName: "Chioma", lastName: "Eze" },
      ],
    });
    await bookingService.payForBooking("attendee-1", booking.reference);
    await bookingService.refundTicket("attendee-1", booking.reference, booking.tickets[1].id);
    repository.close();
    repository = createSqliteRepository({ filename });

    const savedEvent = await repository.getEvent(event.id);
    const savedTier = await repository.getTier(tier.id);
    const savedBooking = await repository.getBookingByReference(booking.reference);
    assert.equal(savedEvent.status, "published");
    assert.deepEqual(savedEvent.tierIds, [tier.id]);
    assert.equal(savedTier.sold, 2);
    assert.equal(savedBooking.status, "paid");
    assert.equal(savedBooking.refundedAmountInKobo, 500000);
    assert.deepEqual(
      savedBooking.tickets.map(({ id, status }) => ({ id, status })),
      [
        { id: booking.tickets[0].id, status: "valid" },
        { id: booking.tickets[1].id, status: "refunded" },
        { id: booking.tickets[2].id, status: "valid" },
      ],
    );
  });

  it("uses database constraints to reject tier sales beyond capacity", async () => {
    temporaryDirectory = await mkdtemp(path.join(tmpdir(), "capstone-sqlite-check-"));
    repository = createSqliteRepository({
      filename: path.join(temporaryDirectory, "test.sqlite"),
    });
    const eventService = createEventService(repository);
    const event = await eventService.createEvent("organizer-1", {
      title: "Constraint Test",
      city: "Lagos",
      startsAt: "2030-01-05",
    });
    const tier = await eventService.addTier("organizer-1", event.id, {
      name: "General",
      priceInKobo: 500000,
      capacity: 1,
    });

    await assert.rejects(
      repository.saveTier({ ...tier, sold: 2 }),
      /CHECK constraint failed/,
    );
    assert.equal((await repository.getTier(tier.id)).sold, 0);
  });

  it("adds authentication columns to an existing Build 5 user table without losing records", async () => {
    temporaryDirectory = await mkdtemp(path.join(tmpdir(), "capstone-sqlite-migration-"));
    const filename = path.join(temporaryDirectory, "legacy.sqlite");
    const legacyDatabase = new DatabaseSync(filename);
    legacyDatabase.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, created_at TEXT NOT NULL);
      INSERT INTO users (id, created_at) VALUES ('legacy-organizer', '2026-01-01T00:00:00.000Z');
      CREATE TABLE events (
        id TEXT PRIMARY KEY,
        organizer_id TEXT NOT NULL REFERENCES users(id),
        title TEXT NOT NULL,
        city TEXT NOT NULL,
        venue TEXT NOT NULL DEFAULT '',
        starts_at TEXT NOT NULL,
        status TEXT NOT NULL
      );
      INSERT INTO events
        (id, organizer_id, title, city, venue, starts_at, status)
      VALUES
        ('legacy-event', 'legacy-organizer', 'Saved event', 'Lagos', 'Hall',
         '2027-01-01T10:00:00.000Z', 'published');
    `);
    legacyDatabase.close();

    repository = createSqliteRepository({ filename });
    const legacyUser = await repository.getUserById("legacy-organizer");
    const savedEvent = await repository.getEvent("legacy-event");
    assert.equal(legacyUser.role, "attendee");
    assert.equal(legacyUser.status, "active");
    assert.equal(legacyUser.email, null);
    assert.equal(savedEvent.title, "Saved event");

    const newUser = {
      id: "new-attendee",
      email: "attendee@example.test",
      passwordHash: "scrypt-test-hash",
      role: "attendee",
      status: "active",
      isAdmin: false,
      createdAt: new Date().toISOString(),
    };
    await repository.createUser(newUser);
    assert.equal((await repository.getUserByEmail("attendee@example.test")).id, "new-attendee");
  });

  it("adds lifecycle columns and indexes to an existing Build 5 booking database", async () => {
    temporaryDirectory = await mkdtemp(path.join(tmpdir(), "capstone-sqlite-booking-migration-"));
    const filename = path.join(temporaryDirectory, "legacy.sqlite");
    const legacyDatabase = new DatabaseSync(filename);
    legacyDatabase.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, created_at TEXT NOT NULL);
      CREATE TABLE events (
        id TEXT PRIMARY KEY, organizer_id TEXT NOT NULL, title TEXT NOT NULL,
        city TEXT NOT NULL, venue TEXT NOT NULL, starts_at TEXT NOT NULL, status TEXT NOT NULL
      );
      CREATE TABLE ticket_tiers (
        id TEXT PRIMARY KEY, event_id TEXT NOT NULL, name TEXT NOT NULL,
        price_in_kobo INTEGER NOT NULL, capacity INTEGER NOT NULL, sold INTEGER NOT NULL
      );
      CREATE TABLE bookings (
        id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, booked_by TEXT NOT NULL,
        tier_id TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL,
        paid_at TEXT, amount_in_kobo INTEGER NOT NULL, refunded_amount_in_kobo INTEGER NOT NULL
      );
      CREATE TABLE tickets (
        id TEXT PRIMARY KEY, booking_id TEXT NOT NULL, first_name TEXT NOT NULL,
        last_name TEXT NOT NULL, holder_name TEXT NOT NULL, price_in_kobo INTEGER NOT NULL,
        status TEXT NOT NULL, issued_at TEXT NOT NULL, used_at TEXT, refunded_at TEXT
      );
      INSERT INTO users VALUES ('organizer-1', '2026-01-01T00:00:00.000Z');
      INSERT INTO users VALUES ('attendee-1', '2026-01-01T00:00:00.000Z');
      INSERT INTO events VALUES
        ('event-1', 'organizer-1', 'Legacy event', 'Lagos', 'Hall', '2030-01-01T00:00:00.000Z', 'published');
      INSERT INTO ticket_tiers VALUES ('tier-1', 'event-1', 'General', 500000, 1, 1);
      INSERT INTO bookings VALUES
        ('booking-1', 'ABCD-1234', 'attendee-1', 'tier-1', 'pending',
         '2026-01-01T00:00:00.000Z', NULL, 500000, 0);
      INSERT INTO tickets VALUES
        ('ticket-1', 'booking-1', 'Ada', 'Obi', 'Ada Obi', 500000,
         'valid', '2026-01-01T00:00:00.000Z', NULL, NULL);
    `);
    legacyDatabase.close();

    repository = createSqliteRepository({ filename });
    const booking = await repository.getBookingByReference("ABCD-1234");
    assert.equal(booking.tickets[0].id, "ticket-1");
    assert.equal(booking.expiresAt, undefined);
    assert.deepEqual(
      await repository.claimBookingPayment(
        booking.reference,
        booking.bookedBy,
        "claim-1",
        "2026-01-01T00:16:00.000Z",
      ),
      { result: "expired" },
    );
    assert.equal((await repository.getTier("tier-1")).sold, 1);
  });

  it("persists waitlist offers and transfers an expired offer without releasing its seat", async () => {
    temporaryDirectory = await mkdtemp(path.join(tmpdir(), "capstone-sqlite-waitlist-"));
    const filename = path.join(temporaryDirectory, "test.sqlite");
    const currentTime = { value: new Date("2026-01-01T00:00:00.000Z") };
    const clock = createClock(() => currentTime.value);
    repository = createSqliteRepository({ filename });
    const eventService = createEventService(repository);
    const bookingService = createBookingService(repository, createMockPaymentGateway(), { clock });
    const waitlistService = createWaitlistService(repository, { clock });
    const maintenance = createMaintenanceService(bookingService, waitlistService);
    const event = await eventService.createEvent("organizer-1", {
      title: "Waitlist persistence",
      city: "Lagos",
      startsAt: "2030-01-01T16:00:00.000Z",
    });
    const tier = await eventService.addTier("organizer-1", event.id, {
      name: "General",
      priceInKobo: 500_000,
      capacity: 1,
    });
    await eventService.publishEvent("organizer-1", event.id);
    for (const id of ["attendee-2", "attendee-3"]) {
      await repository.createUser({
        id,
        email: `${id}@example.test`,
        passwordHash: "test-hash",
        role: "attendee",
        status: "active",
        isAdmin: false,
        createdAt: currentTime.value.toISOString(),
      });
    }

    const booking = await bookingService.createBooking("attendee-1", {
      tierId: tier.id,
      tickets: [{ firstName: "Ada", lastName: "Obi" }],
    });
    await waitlistService.join("attendee-2", {
      tierId: tier.id,
      firstName: "First",
      lastName: "Waiter",
    });
    await waitlistService.join("attendee-3", {
      tierId: tier.id,
      firstName: "Next",
      lastName: "Waiter",
    });
    currentTime.value = new Date(booking.expiresAt);
    await maintenance.run();
    assert.equal((await waitlistService.listOffers("attendee-2")).length, 1);
    assert.equal((await repository.getTier(tier.id)).sold, 1);

    repository.close();
    repository = createSqliteRepository({ filename });
    const reopenedWaitlist = createWaitlistService(repository, { clock });
    const reopenedMaintenance = createMaintenanceService(
      createBookingService(repository, createMockPaymentGateway(), { clock }),
      reopenedWaitlist,
    );
    assert.equal((await reopenedWaitlist.listOffers("attendee-2")).length, 1);
    currentTime.value = new Date(currentTime.value.getTime() + 10 * 60 * 1000);
    await reopenedMaintenance.run();
    assert.equal((await reopenedWaitlist.listOffers("attendee-2")).length, 0);
    const [nextOffer] = await reopenedWaitlist.listOffers("attendee-3");
    assert.equal(nextOffer.firstName, "Next");
    assert.equal((await repository.getTier(tier.id)).sold, 1);
    const acceptedBooking = await reopenedWaitlist.accept("attendee-3", nextOffer.id);
    assert.equal(acceptedBooking.status, "pending");
    assert.equal(acceptedBooking.tickets[0].holderName, "Next Waiter");
    assert.equal((await repository.getTier(tier.id)).sold, 1);
  });
});
