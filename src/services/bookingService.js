import { DomainError } from "../domain/errors.js";
import { newId, newReference } from "../domain/ids.js";
import { assertTicketTransition, assertTransition, transitionBooking, transitionTicket } from "../domain/bookingStateMachine.js";
import { calculateRefund } from "../domain/refundPolicy.js";
import { PENDING_BOOKING_MILLISECONDS, WAITLIST_OFFER_MILLISECONDS } from "../domain/lifecycleTiming.js";
import { createClock } from "../lib/clock.js";

const MAX_TICKETS_PER_BOOKING = 10;

function requireText(value, field) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new DomainError("VALIDATION", `${field} is required`);
  }
  return value.trim();
}

function requireObject(value, field) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new DomainError("VALIDATION", `${field} must be an object`);
  }
  return value;
}

function requireAttendees(value) {
  if (
    !Array.isArray(value)
    || value.length < 1
    || value.length > MAX_TICKETS_PER_BOOKING
  ) {
    throw new DomainError(
      "VALIDATION",
      `tickets must contain 1 to ${MAX_TICKETS_PER_BOOKING} attendees`,
    );
  }

  return value.map((attendee, index) => {
    const body = requireObject(attendee, `Ticket ${index + 1}`);
    const firstName = requireText(body.firstName, `Ticket ${index + 1} firstName`);
    const lastName = requireText(body.lastName, `Ticket ${index + 1} lastName`);
    return { firstName, lastName, holderName: `${firstName} ${lastName}` };
  });
}

export function createBookingService(repository, paymentGateway, { clock = createClock() } = {}) {
  const timestamp = () => clock.now().toISOString();
  const offerExpiry = (from) => new Date(new Date(from).getTime() + WAITLIST_OFFER_MILLISECONDS).toISOString();

  return {
    async createBooking(attendeeId, input) {
      const userId = requireText(attendeeId, "attendeeId");
      const body = requireObject(input, "Booking");
      const tierId = requireText(body.tierId, "tierId");
      const attendees = requireAttendees(body.tickets);
      const tier = await repository.getTier(tierId);
      if (!tier) throw new DomainError("NOT_FOUND", "Ticket tier not found");

      const event = await repository.getEvent(tier.eventId);
      if (!event) throw new DomainError("NOT_FOUND", "Event not found");
      if (event.status !== "published") {
        throw new DomainError("INVALID_STATE", "Tickets can only be booked for published events");
      }

      const amountInKobo = tier.priceInKobo * attendees.length;
      if (!Number.isSafeInteger(amountInKobo)) {
        throw new DomainError("VALIDATION", "Booking total must be a whole number of kobo");
      }

      let reference;
      do {
        reference = newReference();
      } while (await repository.getBookingByReference(reference));

      const createdAt = timestamp();
      const booking = {
        id: newId(),
        reference,
        bookedBy: userId,
        tierId: tier.id,
        status: "pending",
        createdAt,
        expiresAt: new Date(clock.now().getTime() + PENDING_BOOKING_MILLISECONDS).toISOString(),
        amountInKobo,
        refundedAmountInKobo: 0,
        tickets: attendees.map(({ firstName, lastName, holderName }) => ({
          id: newId(),
          firstName,
          lastName,
          holderName,
          priceInKobo: tier.priceInKobo,
          status: "valid",
          issuedAt: createdAt,
          usedAt: null,
        })),
      };

      const reserved = await repository.saveBookingWithSeatReservation(booking, attendees.length);
      if (!reserved) throw new DomainError("SOLD_OUT", `${tier.name} does not have enough seats`);
      return booking;
    },

    async payForBooking(attendeeId, reference, paymentToken = "mock-card-approved") {
      if (!["mock-card-approved", "mock-card-declined"].includes(paymentToken)) {
        throw new DomainError("VALIDATION", "Payment token is not a supported mock result");
      }
      const userId = requireText(attendeeId, "attendeeId");
      const claimId = newId();
      const claim = await repository.claimBookingPayment(reference, userId, claimId, timestamp());
      if (claim.result === "not_found") throw new DomainError("NOT_FOUND", "Booking not found");
      if (claim.result === "expired") throw new DomainError("BOOKING_EXPIRED", "The 15-minute payment window has expired");
      if (claim.result !== "claimed") {
        const booking = await repository.getBookingByReference(reference);
        if (!booking || booking.bookedBy !== userId) throw new DomainError("NOT_FOUND", "Booking not found");
        assertTransition(booking.status, "paid");
        throw new DomainError("INVALID_STATE", "A payment or cancellation is already being processed");
      }

      try {
        const booking = await repository.getBookingByReference(reference);
        const result = await paymentGateway.charge({
          amountInKobo: booking.amountInKobo,
          paymentToken,
        });
        if (!result.approved) throw new DomainError("PAYMENT_DECLINED", "Mock payment was declined");
        const paid = await repository.completeBookingPayment(reference, claimId, timestamp());
        if (!paid) throw new DomainError("INVALID_STATE", "Booking payment could not be completed");
        return paid;
      } catch (error) {
        await repository.releaseBookingPaymentClaim(reference, claimId);
        throw error;
      }
    },

    async refundTicket(attendeeId, reference, ticketId) {
      const userId = requireText(attendeeId, "attendeeId");
      const booking = await repository.getBookingByReference(reference);
      if (!booking) throw new DomainError("NOT_FOUND", "Booking not found");
      if (booking.bookedBy !== userId) {
        throw new DomainError("NOT_FOUND", "Booking not found");
      }
      if (booking.status !== "paid") {
        throw new DomainError("INVALID_TRANSITION", "Only a paid booking can be refunded");
      }

      const ticket = booking.tickets.find((item) => item.id === ticketId);
      if (!ticket) throw new DomainError("NOT_FOUND", "Ticket not found in this booking");
      assertTicketTransition(ticket.status, "refunded");

      const tier = await repository.getTier(booking.tierId);
      if (!tier) throw new DomainError("NOT_FOUND", "Ticket tier not found");
      if (tier.sold < 1) {
        throw new DomainError("INVALID_STATE", "No sold seat is available to release for this ticket");
      }
      if (!Number.isSafeInteger(ticket.priceInKobo) || ticket.priceInKobo < 1) {
        throw new DomainError("INVALID_STATE", "Ticket has an invalid refund amount");
      }

      const claimId = newId();
      if (!await repository.claimTicketRefund(reference, userId, ticketId, claimId)) {
        throw new DomainError("INVALID_STATE", "This ticket is already being refunded or cancelled");
      }
      try {
        const result = await paymentGateway.refund({
          amountInKobo: ticket.priceInKobo,
          bookingReference: booking.reference,
          ticketId: ticket.id,
        });
        if (!result.approved) throw new DomainError("REFUND_DECLINED", "Mock refund was declined");
        const refundedAt = timestamp();
        const completion = await repository.completeTicketRefund(
          booking,
          ticketId,
          claimId,
          refundedAt,
          offerExpiry(refundedAt),
        );
        if (!completion.completed) throw new DomainError("INVALID_STATE", "Ticket refund could not be completed");
        return completion.booking;
      } catch (error) {
        await repository.releaseTicketRefundClaim(ticketId, claimId);
        throw error;
      }
    },

    async cancelBooking(attendeeId, reference) {
      const userId = requireText(attendeeId, "attendeeId");
      const booking = await repository.getBookingByReference(reference);
      if (!booking) throw new DomainError("NOT_FOUND", "Booking not found");
      if (booking.bookedBy !== userId) {
        throw new DomainError("NOT_FOUND", "Booking not found");
      }
      const tier = await repository.getTier(booking.tierId);
      if (!tier) throw new DomainError("NOT_FOUND", "Ticket tier not found");
      const event = await repository.getEvent(tier.eventId);
      if (!event) throw new DomainError("NOT_FOUND", "Event not found");
      if (!["pending", "paid"].includes(booking.status)) {
        throw new DomainError("INVALID_TRANSITION", "Only pending or paid bookings can be cancelled");
      }
      const quote = calculateRefund({
        amountInKobo: booking.tickets
          .filter((ticket) => ticket.status === "valid")
          .reduce((total, ticket) => total + ticket.priceInKobo, 0),
        startsAt: event.startsAt,
        now: clock.now(),
      });
      const refundAmountInKobo = booking.status === "paid" ? quote.amountInKobo : 0;
      const ticketsToCancel = booking.tickets.filter((ticket) => ticket.status === "valid");
      for (const ticket of booking.tickets) {
        if (ticket.status === "valid") {
          assertTicketTransition(ticket.status, refundAmountInKobo > 0 ? "refunded" : "cancelled");
        }
      }
      const targetStatus = refundAmountInKobo > 0 ? "refunded" : "cancelled";
      assertTransition(booking.status, targetStatus);
      const claimId = newId();
      if (!await repository.claimBookingCancellation(reference, userId, claimId)) {
        throw new DomainError("INVALID_STATE", "This booking is already being paid, refunded, or cancelled");
      }
      try {
        if (booking.status === "paid" && refundAmountInKobo > 0) {
          const result = await paymentGateway.refund({
            amountInKobo: refundAmountInKobo,
            bookingReference: booking.reference,
          });
          if (!result.approved) throw new DomainError("REFUND_DECLINED", "Mock refund was declined");
        }
        transitionBooking(booking, targetStatus);
        booking.refundedAmountInKobo = (booking.refundedAmountInKobo ?? 0) + refundAmountInKobo;
        for (const ticket of booking.tickets) {
          if (ticket.status !== "valid") continue;
          transitionTicket(ticket, targetStatus === "refunded" ? "refunded" : "cancelled");
          if (targetStatus === "refunded") ticket.refundedAt = timestamp();
        }
        const completedAt = timestamp();
        const completion = await repository.completeBookingCancellation(
          booking,
          claimId,
          ticketsToCancel.length,
          completedAt,
          offerExpiry(completedAt),
        );
        if (!completion.completed) throw new DomainError("INVALID_STATE", "Booking cancellation could not be completed");
        return completion.booking;
      } catch (error) {
        await repository.releaseBookingCancellationClaim(reference, claimId);
        throw error;
      }
    },

    async getCancellationQuote(attendeeId, reference) {
      const userId = requireText(attendeeId, "attendeeId");
      const booking = await repository.getBookingByReference(reference);
      if (!booking || booking.bookedBy !== userId) throw new DomainError("NOT_FOUND", "Booking not found");
      if (!["pending", "paid"].includes(booking.status)) {
        throw new DomainError("INVALID_TRANSITION", "Only pending or paid bookings can be cancelled");
      }
      const tier = await repository.getTier(booking.tierId);
      const event = tier ? await repository.getEvent(tier.eventId) : undefined;
      if (!event) throw new DomainError("NOT_FOUND", "Event not found");
      const amountInKobo = booking.tickets
        .filter((ticket) => ticket.status === "valid")
        .reduce((total, ticket) => total + ticket.priceInKobo, 0);
      const quote = calculateRefund({ amountInKobo, startsAt: event.startsAt, now: clock.now() });
      if (booking.status === "pending") {
        return { amountInKobo: 0, percentage: 0, currency: "kobo" };
      }
      return { ...quote, currency: "kobo" };
    },

    async expirePendingBookings() {
      const now = timestamp();
      return repository.expirePendingBookings(now, offerExpiry(now));
    },

    async listBookingsForAttendee(attendeeId) {
      const userId = requireText(attendeeId, "attendeeId");
      const bookings = await repository.listBookingsByUser(userId);
      return Promise.all(bookings.map(async (booking) => {
        const tier = await repository.getTier(booking.tierId);
        const event = tier ? await repository.getEvent(tier.eventId) : undefined;
        return {
          ...booking,
          tier: tier ? { id: tier.id, name: tier.name } : null,
          event: event
            ? { id: event.id, title: event.title, city: event.city, startsAt: event.startsAt }
            : null,
        };
      }));
    },

    async getBookingForAttendee(attendeeId, reference) {
      const userId = requireText(attendeeId, "attendeeId");
      const booking = await repository.getBookingByReference(reference);
      if (!booking || booking.bookedBy !== userId) {
        throw new DomainError("NOT_FOUND", "Booking not found");
      }
      const tier = await repository.getTier(booking.tierId);
      const event = tier ? await repository.getEvent(tier.eventId) : undefined;
      return {
        ...booking,
        tier: tier ? { id: tier.id, name: tier.name } : null,
        event: event
          ? { id: event.id, title: event.title, city: event.city, startsAt: event.startsAt }
          : null,
      };
    },
  };
}
