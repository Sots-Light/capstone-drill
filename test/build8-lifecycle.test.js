import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { calculateRefund } from "../src/domain/refundPolicy.js";
import { createClock } from "../src/lib/clock.js";
import { createMemoryRepository } from "../src/repositories/memory.js";
import { createMockPaymentGateway } from "../src/lib/mockPaymentGateway.js";
import { createBookingService } from "../src/services/bookingService.js";
import { createEventService } from "../src/services/eventService.js";
import { createWaitlistService } from "../src/services/waitlistService.js";
import { createMaintenanceService } from "../src/services/maintenanceService.js";

const DAY = 24 * 60 * 60 * 1000;

describe("Build 8 booking lifecycle", () => {
  it("calculates cancellation refunds at the 7-day and 2-day boundaries", () => {
    const now = new Date("2026-01-01T00:00:00.000Z");
    const refundAt = (days) => calculateRefund({
      amountInKobo: 10_001,
      startsAt: new Date(now.getTime() + days * DAY),
      now,
    });

    assert.deepEqual(refundAt(7), { amountInKobo: 10_001, percentage: 100 });
    assert.deepEqual(refundAt(7 - 1 / DAY), { amountInKobo: 5_000, percentage: 50 });
    assert.deepEqual(refundAt(2), { amountInKobo: 5_000, percentage: 50 });
    assert.deepEqual(refundAt(2 - 1 / DAY), { amountInKobo: 0, percentage: 0 });
    assert.throws(
      () => calculateRefund({ amountInKobo: 1, startsAt: now, now }),
      { code: "EVENT_STARTED" },
    );
  });

  it("refunds a paid booking using the policy and transfers a freed seat to a waiter", async () => {
    const currentTime = { value: new Date("2026-01-01T00:00:00.000Z") };
    const clock = createClock(() => currentTime.value);
    const repository = createMemoryRepository();
    const events = createEventService(repository);
    const bookings = createBookingService(repository, createMockPaymentGateway(), { clock });
    const waitlist = createWaitlistService(repository, { clock });
    const event = await events.createEvent("organizer-1", {
      title: "Future event",
      city: "Lagos",
      startsAt: "2030-01-01T00:00:00.000Z",
    });
    const tier = await events.addTier("organizer-1", event.id, {
      name: "General",
      priceInKobo: 10_001,
      capacity: 1,
    });
    await events.publishEvent("organizer-1", event.id);

    const booking = await bookings.createBooking("attendee-1", {
      tierId: tier.id,
      tickets: [{ firstName: "Ada", lastName: "Obi" }],
    });
    assert.equal(
      new Date(booking.expiresAt).getTime() - new Date(booking.createdAt).getTime(),
      15 * 60 * 1000,
    );
    await bookings.payForBooking("attendee-1", booking.reference);
    const waitlistEntry = await waitlist.join("attendee-2", {
      tierId: tier.id,
      firstName: "Tunde",
      lastName: "Bello",
    });

    const refunded = await bookings.cancelBooking("attendee-1", booking.reference);
    assert.equal(refunded.status, "refunded");
    assert.equal(refunded.refundedAmountInKobo, 10_001);
    assert.equal((await repository.getTier(tier.id)).sold, 1);
    const [offer] = await waitlist.listOffers("attendee-2");
    assert.equal(offer.id, waitlistEntry.id);
    assert.equal(
      new Date(offer.offerExpiresAt).getTime() - currentTime.value.getTime(),
      10 * 60 * 1000,
    );

    const accepted = await waitlist.accept("attendee-2", offer.id);
    assert.equal(accepted.status, "pending");
    assert.equal(accepted.tickets[0].holderName, "Tunde Bello");
    assert.equal((await repository.getTier(tier.id)).sold, 1);
    assert.deepEqual(await waitlist.listOffers("attendee-2"), []);
  });

  it("expires unpaid holds and offers the held seat to the next waiter", async () => {
    const currentTime = { value: new Date("2026-01-01T00:00:00.000Z") };
    const clock = createClock(() => currentTime.value);
    const repository = createMemoryRepository();
    const events = createEventService(repository);
    const bookings = createBookingService(repository, createMockPaymentGateway(), { clock });
    const waitlist = createWaitlistService(repository, { clock });
    const maintenance = createMaintenanceService(bookings, waitlist);
    const event = await events.createEvent("organizer-1", {
      title: "Future event",
      city: "Lagos",
      startsAt: "2030-01-01T00:00:00.000Z",
    });
    const tier = await events.addTier("organizer-1", event.id, {
      name: "General",
      priceInKobo: 5_000,
      capacity: 1,
    });
    await events.publishEvent("organizer-1", event.id);
    const booking = await bookings.createBooking("attendee-1", {
      tierId: tier.id,
      tickets: [{ firstName: "Ada", lastName: "Obi" }],
    });
    await waitlist.join("attendee-2", { tierId: tier.id, firstName: "First", lastName: "Waiter" });
    await waitlist.join("attendee-3", { tierId: tier.id, firstName: "Next", lastName: "Waiter" });

    currentTime.value = new Date(booking.expiresAt);
    await assert.rejects(
      bookings.payForBooking("attendee-1", booking.reference),
      { code: "BOOKING_EXPIRED" },
    );
    const firstMaintenance = await maintenance.run();
    assert.deepEqual(firstMaintenance.cancelledBookings, [booking.reference]);
    const [firstOffer] = await waitlist.listOffers("attendee-2");
    assert.ok(firstOffer);
    assert.equal((await repository.getTier(tier.id)).sold, 1);

    currentTime.value = new Date(currentTime.value.getTime() + 10 * 60 * 1000);
    await assert.rejects(
      waitlist.accept("attendee-2", firstOffer.id),
      { code: "OFFER_EXPIRED" },
    );
    await maintenance.run();
    const [nextOffer] = await waitlist.listOffers("attendee-3");
    assert.equal(nextOffer.firstName, "Next");
    assert.equal((await repository.getTier(tier.id)).sold, 1);
  });

  it("uses atomic claims so concurrent payment and cancellation requests charge/refund once", async () => {
    let charges = 0;
    let refunds = 0;
    const paymentGateway = {
      async charge({ amountInKobo }) {
        charges += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return { approved: true, amountInKobo };
      },
      async refund({ amountInKobo }) {
        refunds += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return { approved: true, amountInKobo };
      },
    };
    const clock = createClock(() => new Date("2026-01-01T00:00:00.000Z"));
    const repository = createMemoryRepository();
    const events = createEventService(repository);
    const bookings = createBookingService(repository, paymentGateway, { clock });
    const event = await events.createEvent("organizer-1", {
      title: "Future event",
      city: "Lagos",
      startsAt: "2030-01-01T00:00:00.000Z",
    });
    const tier = await events.addTier("organizer-1", event.id, {
      name: "General",
      priceInKobo: 10_000,
      capacity: 1,
    });
    await events.publishEvent("organizer-1", event.id);
    const booking = await bookings.createBooking("attendee-1", {
      tierId: tier.id,
      tickets: [{ firstName: "Ada", lastName: "Obi" }],
    });

    const paymentAttempts = await Promise.allSettled([
      bookings.payForBooking("attendee-1", booking.reference),
      bookings.payForBooking("attendee-1", booking.reference),
    ]);
    assert.equal(paymentAttempts.filter((attempt) => attempt.status === "fulfilled").length, 1);
    assert.equal(charges, 1);

    const cancellationAttempts = await Promise.allSettled([
      bookings.cancelBooking("attendee-1", booking.reference),
      bookings.cancelBooking("attendee-1", booking.reference),
    ]);
    assert.equal(cancellationAttempts.filter((attempt) => attempt.status === "fulfilled").length, 1);
    assert.equal(refunds, 1);
    assert.equal((await repository.getTier(tier.id)).sold, 0);
  });
});
