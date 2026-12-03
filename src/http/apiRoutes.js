import { DomainError } from "../domain/errors.js";
import { createGuards } from "./guards.js";
import { createRouter } from "./router.js";
import { createRateLimiter } from "../lib/rateLimit.js";

function parseBoolean(value, field) {
  if (value === undefined) return undefined;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new DomainError("VALIDATION", `${field} must be true or false`);
}

function parsePrice(value) {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value)) {
    throw new DomainError("VALIDATION", "maxPriceInKobo must be a whole number");
  }
  const price = Number(value);
  if (!Number.isSafeInteger(price)) {
    throw new DomainError("VALIDATION", "maxPriceInKobo must be a whole number");
  }
  return price;
}

function eventCriteria(searchParams) {
  const criteria = {};
  for (const key of ["q", "city", "from", "to"]) {
    if (searchParams.has(key)) criteria[key] = searchParams.get(key);
  }
  const maxPriceInKobo = parsePrice(searchParams.get("maxPriceInKobo") ?? undefined);
  if (maxPriceInKobo !== undefined) criteria.maxPriceInKobo = maxPriceInKobo;
  const onlyAvailable = parseBoolean(searchParams.get("onlyAvailable") ?? undefined, "onlyAvailable");
  if (onlyAvailable !== undefined) criteria.onlyAvailable = onlyAvailable;
  return criteria;
}

export function createApiRouter({
  authService,
  eventService,
  bookingService,
  waitlistService,
  checkinService,
  tokenSecret,
}) {
  const router = createRouter();
  const guards = createGuards({ authService, tokenSecret });
  const loginRateLimit = createRateLimiter({ limit: 10, windowMilliseconds: 15 * 60 * 1000 });
  const checkinRateLimit = createRateLimiter({ limit: 30, windowMilliseconds: 60 * 1000 });

  router.add("POST", "/api/auth/signup", async ({ request }) => ({
    statusCode: 201,
    body: await authService.signUp(request.body),
  }));

  router.add("POST", "/api/auth/login", async ({ request, clientIp }) => {
    loginRateLimit.consume(clientIp);
    return { body: await authService.logIn(request.body) };
  });

  router.add("GET", "/api/auth/me", async ({ request }) => {
    const user = await guards.requireUser(request);
    return { body: await authService.getMe(user.id) };
  });

  router.add("GET", "/api/events", async ({ searchParams }) => ({
    body: await eventService.searchEvents(
      eventCriteria(searchParams),
      searchParams.get("sortBy") ?? "date",
    ),
  }));

  router.add("GET", "/api/events/:id", async ({ params }) => ({
    body: await eventService.getEvent(params.id),
  }));

  router.add("POST", "/api/events", async ({ request }) => {
    const user = await guards.requireRole("organizer")(request);
    return {
      statusCode: 201,
      body: await eventService.createEvent(user.id, request.body),
    };
  });

  router.add("POST", "/api/events/:id/tiers", async ({ request, params }) => {
    const user = await guards.requireRole("organizer")(request);
    return {
      statusCode: 201,
      body: await eventService.addTier(user.id, params.id, request.body),
    };
  });

  router.add("POST", "/api/events/:id/publish", async ({ request, params }) => {
    const user = await guards.requireRole("organizer")(request);
    return { body: await eventService.publishEvent(user.id, params.id) };
  });

  router.add("POST", "/api/events/:id/unpublish", async ({ request, params }) => {
    const user = await guards.requireRole("organizer")(request);
    return { body: await eventService.unpublishEvent(user.id, params.id) };
  });

  router.add("GET", "/api/organizer/events", async ({ request }) => {
    const user = await guards.requireRole("organizer")(request);
    return { body: await eventService.listOrganizerEvents(user.id) };
  });

  router.add("POST", "/api/bookings", async ({ request }) => {
    const user = await guards.requireRole("attendee")(request);
    return {
      statusCode: 201,
      body: await bookingService.createBooking(user.id, request.body),
    };
  });

  router.add("GET", "/api/bookings", async ({ request }) => {
    const user = await guards.requireRole("attendee")(request);
    const bookings = await bookingService.listBookingsForAttendee(user.id);
    return {
      body: bookings.map((booking) => (
        ["paid", "checked_in"].includes(booking.status)
          ? { ...booking, checkinCode: checkinService.createCode(booking.reference) }
          : booking
      )),
    };
  });

  router.add("GET", "/api/bookings/:reference", async ({ request, params }) => {
    const user = await guards.requireRole("attendee")(request);
    return {
      body: await bookingService.getBookingForAttendee(user.id, params.reference),
    };
  });

  router.add("GET", "/api/bookings/:reference/cancellation-quote", async ({ request, params }) => {
    const user = await guards.requireRole("attendee")(request);
    return { body: await bookingService.getCancellationQuote(user.id, params.reference) };
  });

  router.add("POST", "/api/bookings/:reference/pay", async ({ request, params }) => {
    const user = await guards.requireRole("attendee")(request);
    const paymentToken = request.body?.paymentToken ?? "mock-card-approved";
    if (!["mock-card-approved", "mock-card-declined"].includes(paymentToken)) {
      throw new DomainError("VALIDATION", "Payment token is not a supported mock result");
    }
    return {
      body: await bookingService.payForBooking(user.id, params.reference, paymentToken),
    };
  });

  router.add("POST", "/api/bookings/:reference/tickets/:ticketId/refund", async ({ request, params }) => {
    const user = await guards.requireRole("attendee")(request);
    return {
      body: await bookingService.refundTicket(user.id, params.reference, params.ticketId),
    };
  });

  router.add("POST", "/api/bookings/:reference/cancel", async ({ request, params }) => {
    const user = await guards.requireRole("attendee")(request);
    return {
      body: await bookingService.cancelBooking(user.id, params.reference),
    };
  });

  router.add("POST", "/api/waitlist", async ({ request }) => {
    const user = await guards.requireRole("attendee")(request);
    return {
      statusCode: 201,
      body: await waitlistService.join(user.id, request.body),
    };
  });

  router.add("GET", "/api/waitlist/offers", async ({ request }) => {
    const user = await guards.requireRole("attendee")(request);
    return { body: await waitlistService.listOffers(user.id) };
  });

  router.add("POST", "/api/waitlist/:id/accept", async ({ request, params }) => {
    const user = await guards.requireRole("attendee")(request);
    return { body: await waitlistService.accept(user.id, params.id) };
  });

  router.add("POST", "/api/checkin", async ({ request, clientIp }) => {
    checkinRateLimit.consume(clientIp);
    await guards.requireRole("staff")(request);
    return { body: await checkinService.checkIn(request.body?.code, request.body?.eventId) };
  });

  router.add("GET", "/api/admin/organizers", async ({ request }) => {
    await guards.requireAdmin(request);
    return { body: await authService.listPendingOrganizers() };
  });

  router.add("POST", "/api/admin/organizers/:id/approve", async ({ request, params }) => {
    await guards.requireAdmin(request);
    return { body: await authService.setOrganizerStatus(params.id, "active") };
  });

  router.add("POST", "/api/admin/organizers/:id/reject", async ({ request, params }) => {
    await guards.requireAdmin(request);
    return { body: await authService.setOrganizerStatus(params.id, "rejected") };
  });

  router.add("POST", "/api/admin/staff", async ({ request }) => {
    await guards.requireAdmin(request);
    return {
      statusCode: 201,
      body: await authService.createStaff(request.body),
    };
  });

  return router;
}
