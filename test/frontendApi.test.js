import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  approveOrganizer,
  acceptWaitlistOffer,
  cancelBooking,
  checkinTicket,
  createBooking,
  getCancellationQuote,
  getEvent,
  joinWaitlist,
  listEvents,
  listWaitlistOffers,
  listPendingOrganizers,
  pay,
  rejectOrganizer,
} from "../public/js/api.js";
import { formatCountdown, formatMoney } from "../public/js/ui.js";

describe("Build 7 browser API client", () => {
  let originalFetch;
  let originalSessionStorage;
  let calls;
  let responseBody;
  let responseStatus;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    originalSessionStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
    calls = [];
    responseBody = {};
    responseStatus = 200;
    globalThis.fetch = async (url, options) => {
      calls.push({ url: String(url), options });
      return new Response(JSON.stringify(responseBody), {
        status: responseStatus,
        headers: { "content-type": "application/json" },
      });
    };
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: {
        values: new Map([["ticketdrill-session-token", "signed-test-token"]]),
        getItem(key) { return this.values.get(key) ?? null; },
        setItem(key, value) { this.values.set(key, value); },
        removeItem(key) { this.values.delete(key); },
      },
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalSessionStorage) {
      Object.defineProperty(globalThis, "sessionStorage", originalSessionStorage);
    } else {
      delete globalThis.sessionStorage;
    }
  });

  it("uses the real event endpoint with matching filter names", async () => {
    responseBody = [{
      id: "event-1",
      title: "Lagos Jazz",
      city: "Lagos",
      venue: "Hall",
      startsAt: "2030-01-05T16:00:00.000Z",
      minPriceInKobo: 250000,
      seatsLeft: 12,
    }];

    const { events } = await listEvents({
      q: "jazz",
      city: "Lagos",
      from: "2030-01-01",
      to: "2030-01-31",
      maxPriceInKobo: 300000,
      onlyAvailable: true,
      sort: "price",
    });

    const url = new URL(calls[0].url, "http://localhost");
    assert.equal(url.pathname, "/api/events");
    assert.equal(url.searchParams.get("sortBy"), "price");
    assert.equal(url.searchParams.get("maxPriceInKobo"), "300000");
    assert.equal(url.searchParams.get("onlyAvailable"), "true");
    assert.equal(events[0].minPriceInKobo, 250000);
    assert.equal(events[0].seatsLeft, 12);
    assert.equal(calls[0].options.headers.authorization, undefined);
  });

  it("gets event details and sends booking/payment requests with the bearer token", async () => {
    responseBody = { id: "event-1", tiers: [] };
    const { event } = await getEvent("event-1");
    assert.equal(event.id, "event-1");

    responseBody = {
      id: "booking-1",
      reference: "ABCD-1234",
      status: "pending",
      amountInKobo: 500000,
      tickets: [{ id: "ticket-1", firstName: "Ada", lastName: "Obi" }],
    };
    const booking = await createBooking({
      tierId: "tier-1",
      tickets: [{ firstName: "Ada", lastName: "Obi" }],
    });
    await pay(booking.reference, "mock-card-approved");

    assert.equal(calls[1].options.headers.authorization, "Bearer signed-test-token");
    assert.deepEqual(JSON.parse(calls[1].options.body), {
      tierId: "tier-1",
      tickets: [{ firstName: "Ada", lastName: "Obi" }],
    });
    assert.equal(calls[2].options.headers.authorization, "Bearer signed-test-token");
    assert.deepEqual(JSON.parse(calls[2].options.body), {
      paymentToken: "mock-card-approved",
    });
  });

  it("converts API errors into useful client errors and formats kobo", async () => {
    responseStatus = 402;
    responseBody = { error: { code: "PAYMENT_DECLINED", message: "Mock payment was declined" } };
    await assert.rejects(pay("ABCD-1234", "mock-card-declined"), {
      code: "PAYMENT_DECLINED",
      status: 402,
    });

    assert.equal(formatMoney(250000), "₦2,500");
    assert.equal(formatMoney(500050), "₦5,000.50");
    assert.equal(formatCountdown(600), "10:00");
    assert.equal(formatCountdown(9), "00:09");
  });

  it("uses the protected admin endpoints for organizer applications", async () => {
    responseBody = [{ id: "organizer/one", email: "organizer@example.test" }];
    const pending = await listPendingOrganizers();
    assert.deepEqual(pending, responseBody);
    await approveOrganizer("organizer/one");
    await rejectOrganizer("organizer-two");

    assert.equal(calls[0].url, "/api/admin/organizers");
    assert.match(calls[0].options.headers.authorization, /^Bearer /);
    assert.equal(calls[1].url, "/api/admin/organizers/organizer%2Fone/approve");
    assert.equal(calls[1].options.method, "POST");
    assert.equal(calls[2].url, "/api/admin/organizers/organizer-two/reject");
    assert.equal(calls[2].options.method, "POST");
  });

  it("uses protected booking and waitlist endpoints", async () => {
    responseBody = { amountInKobo: 250000, percentage: 50 };
    await getCancellationQuote("ABCD-1234");
    await cancelBooking("ABCD-1234");
    await joinWaitlist({ tierId: "tier-1", firstName: "Ada", lastName: "Obi" });
    await listWaitlistOffers();
    await acceptWaitlistOffer("entry/one");

    assert.equal(calls[0].url, "/api/bookings/ABCD-1234/cancellation-quote");
    assert.equal(calls[1].url, "/api/bookings/ABCD-1234/cancel");
    assert.equal(calls[1].options.method, "POST");
    assert.equal(calls[2].url, "/api/waitlist");
    assert.deepEqual(JSON.parse(calls[2].options.body), {
      tierId: "tier-1",
      firstName: "Ada",
      lastName: "Obi",
    });
    assert.equal(calls[3].url, "/api/waitlist/offers");
    assert.equal(calls[4].url, "/api/waitlist/entry%2Fone/accept");
  });

  it("sends staff check-in requests to the protected endpoint", async () => {
    responseBody = {
      status: "checked_in",
      bookingReference: "ABCD-1234",
      checkedInAt: "2030-01-01T10:00:00.000Z",
    };
    const result = await checkinTicket("signed-code", "event-1");

    assert.equal(result.status, "checked_in");
    assert.equal(calls[0].url, "/api/checkin");
    assert.equal(calls[0].options.method, "POST");
    assert.deepEqual(JSON.parse(calls[0].options.body), {
      code: "signed-code",
      eventId: "event-1",
    });
    assert.match(calls[0].options.headers.authorization, /^Bearer /);
  });
});
