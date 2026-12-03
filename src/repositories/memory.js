import { DomainError } from "../domain/errors.js";

export function createMemoryRepository() {
  const events = new Map();
  const tiers = new Map();
  const bookings = new Map();
  const bookingsByReference = new Map();
  const users = new Map();
  const waitlistEntries = new Map();

  function allocateFreedSeats(tierId, quantity, now, offerExpiresAt) {
    const tier = tiers.get(tierId);
    if (!tier || tier.sold < quantity) {
      throw new DomainError("INVALID_STATE", "Cannot release more seats than are currently sold");
    }
    const offers = [];
    for (let index = 0; index < quantity; index += 1) {
      const waiting = [...waitlistEntries.values()]
        .filter((entry) => entry.tierId === tierId && entry.status === "waiting")
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt))[0];
      if (waiting) {
        waiting.status = "offered";
        waiting.offerExpiresAt = offerExpiresAt;
        offers.push(waiting);
      } else {
        tier.sold -= 1;
      }
    }
    return offers;
  }

  return {
    async createUser(user) {
      if ([...users.values()].some((saved) => saved.email === user.email)) {
        const error = new Error("An account with this email already exists");
        error.code = "EMAIL_TAKEN";
        throw error;
      }
      users.set(user.id, user);
      return user;
    },

    async saveUser(user) {
      users.set(user.id, user);
      return user;
    },

    async getUserById(userId) {
      return users.get(userId);
    },

    async getUserByEmail(email) {
      return [...users.values()].find((user) => user.email === email);
    },

    async listUsersByRoleAndStatus(role, status) {
      return [...users.values()].filter((user) => user.role === role && user.status === status);
    },

    async saveEvent(event) {
      events.set(event.id, event);
      return event;
    },

    async getEvent(eventId) {
      return events.get(eventId);
    },

    async listEvents() {
      return [...events.values()];
    },

    async saveTier(tier) {
      tiers.set(tier.id, tier);
      return tier;
    },

    async getTier(tierId) {
      return tiers.get(tierId);
    },

    async listTiersForEvent(eventId) {
      return [...tiers.values()].filter((tier) => tier.eventId === eventId);
    },

    async saveBooking(booking) {
      bookings.set(booking.id, booking);
      bookingsByReference.set(booking.reference, booking);
      return booking;
    },

    async getBookingByReference(reference) {
      return bookingsByReference.get(reference);
    },

    async checkInBooking(reference, eventId, checkedInAt) {
      const booking = bookingsByReference.get(reference);
      if (!booking) return { result: "invalid" };
      const tier = tiers.get(booking.tierId);
      if (!tier || tier.eventId !== eventId) return { result: "invalid" };
      if (booking.status === "checked_in" && booking.checkedInAt) {
        return { result: "duplicate", checkedInAt: booking.checkedInAt };
      }
      if (
        booking.status !== "paid"
        || !booking.tickets.some((ticket) => ticket.status === "valid")
      ) {
        return { result: "invalid" };
      }

      booking.status = "checked_in";
      booking.checkedInAt = checkedInAt;
      return {
        result: "checked_in",
        eventTitle: events.get(tier.eventId)?.title,
        checkedInAt,
      };
    },

    async listBookingsByUser(userId) {
      return [...bookings.values()].filter((booking) => booking.bookedBy === userId);
    },

    async listEventsByOrganizer(organizerId) {
      return [...events.values()].filter((event) => event.organizerId === organizerId);
    },

    async saveBookingWithSeatReservation(booking, quantity) {
      const tier = tiers.get(booking.tierId);
      if (!tier || tier.sold + quantity > tier.capacity) return false;
      tier.sold += quantity;
      bookings.set(booking.id, booking);
      bookingsByReference.set(booking.reference, booking);
      return true;
    },

    async releaseSeats(tierId, quantity) {
      const tier = tiers.get(tierId);
      if (!tier || tier.sold < quantity) return false;
      tier.sold -= quantity;
      return true;
    },

    async claimBookingPayment(reference, userId, claimId, now) {
      const booking = bookingsByReference.get(reference);
      if (!booking || booking.bookedBy !== userId) return { result: "not_found" };
      if (booking.status !== "pending" || booking.paymentClaim || booking.cancellationClaim) {
        return { result: "invalid_state" };
      }
      const expiresAt = booking.expiresAt
        ?? new Date(new Date(booking.createdAt).getTime() + 15 * 60 * 1000).toISOString();
      if (new Date(expiresAt).getTime() <= new Date(now).getTime()) return { result: "expired" };
      booking.paymentClaim = claimId;
      return { result: "claimed" };
    },

    async completeBookingPayment(reference, claimId, paidAt) {
      const booking = bookingsByReference.get(reference);
      if (!booking || booking.status !== "pending" || booking.paymentClaim !== claimId) return undefined;
      booking.status = "paid";
      booking.paidAt = paidAt;
      delete booking.paymentClaim;
      return booking;
    },

    async releaseBookingPaymentClaim(reference, claimId) {
      const booking = bookingsByReference.get(reference);
      if (booking?.paymentClaim === claimId) delete booking.paymentClaim;
    },

    async claimBookingCancellation(reference, userId, claimId) {
      const booking = bookingsByReference.get(reference);
      if (!booking || booking.bookedBy !== userId
        || !["pending", "paid"].includes(booking.status)
        || booking.paymentClaim || booking.cancellationClaim
        || booking.tickets.some((ticket) => ticket.refundClaim)) return false;
      booking.cancellationClaim = claimId;
      return true;
    },

    async releaseBookingCancellationClaim(reference, claimId) {
      const booking = bookingsByReference.get(reference);
      if (booking?.cancellationClaim === claimId) delete booking.cancellationClaim;
    },

    async completeBookingCancellation(booking, claimId, releasedSeats, now, offerExpiresAt) {
      const existing = bookingsByReference.get(booking.reference);
      if (!existing || existing.cancellationClaim !== claimId) return { completed: false, offers: [] };
      const offers = allocateFreedSeats(booking.tierId, releasedSeats, now, offerExpiresAt);
      delete booking.cancellationClaim;
      bookings.set(booking.id, booking);
      bookingsByReference.set(booking.reference, booking);
      return { completed: true, booking, offers };
    },

    async claimTicketRefund(reference, userId, ticketId, claimId) {
      const booking = bookingsByReference.get(reference);
      const ticket = booking?.tickets.find((item) => item.id === ticketId);
      if (!booking || booking.bookedBy !== userId || booking.status !== "paid"
        || booking.cancellationClaim || !ticket || ticket.status !== "valid" || ticket.refundClaim) {
        return false;
      }
      ticket.refundClaim = claimId;
      return true;
    },

    async releaseTicketRefundClaim(ticketId, claimId) {
      for (const booking of bookings.values()) {
        const ticket = booking.tickets.find((item) => item.id === ticketId);
        if (ticket?.refundClaim === claimId) delete ticket.refundClaim;
      }
    },

    async completeTicketRefund(booking, ticketId, claimId, refundedAt, offerExpiresAt) {
      const existing = bookingsByReference.get(booking.reference);
      const ticket = existing?.tickets.find((item) => item.id === ticketId);
      if (!existing || !ticket || ticket.status !== "valid" || ticket.refundClaim !== claimId) {
        return { completed: false, offers: [] };
      }
      ticket.status = "refunded";
      ticket.refundedAt = refundedAt;
      delete ticket.refundClaim;
      existing.refundedAmountInKobo = (existing.refundedAmountInKobo ?? 0) + ticket.priceInKobo;
      if (existing.tickets.every((item) => item.status !== "valid")) existing.status = "refunded";
      const offers = allocateFreedSeats(existing.tierId, 1, refundedAt, offerExpiresAt);
      return { completed: true, booking: existing, offers };
    },

    async joinWaitlist(entry) {
      const tier = tiers.get(entry.tierId);
      if (!tier) return { result: "not_found" };
      if (tier.sold < tier.capacity) return { result: "not_sold_out" };
      if ([...waitlistEntries.values()].some((saved) =>
        saved.tierId === entry.tierId && saved.userId === entry.userId
          && ["waiting", "offered"].includes(saved.status))) {
        return { result: "already_on_waitlist" };
      }
      waitlistEntries.set(entry.id, entry);
      return { result: "joined", entry };
    },

    async listWaitlistOffers(userId) {
      return [...waitlistEntries.values()]
        .filter((entry) => entry.userId === userId && entry.status === "offered")
        .sort((left, right) => left.offerExpiresAt.localeCompare(right.offerExpiresAt))
        .map((entry) => {
          const tier = tiers.get(entry.tierId);
          const event = tier ? events.get(tier.eventId) : undefined;
          return {
            ...entry,
            tier: tier ? { id: tier.id, name: tier.name } : null,
            event: event
              ? { id: event.id, title: event.title, city: event.city, startsAt: event.startsAt }
              : null,
          };
        });
    },

    async acceptWaitlistOffer(entryId, userId, booking, now) {
      const entry = waitlistEntries.get(entryId);
      if (!entry || entry.userId !== userId || entry.status !== "offered") return { result: "not_found" };
      if (new Date(entry.offerExpiresAt).getTime() <= new Date(now).getTime()) return { result: "expired" };
      entry.status = "accepted";
      entry.bookingReference = booking.reference;
      bookings.set(booking.id, booking);
      bookingsByReference.set(booking.reference, booking);
      return { result: "accepted", booking };
    },

    async expireWaitlistOffers(now, offerExpiresAt) {
      const offers = [];
      for (const entry of waitlistEntries.values()) {
        if (entry.status !== "offered" || new Date(entry.offerExpiresAt).getTime() > new Date(now).getTime()) {
          continue;
        }
        entry.status = "expired";
        offers.push(...allocateFreedSeats(entry.tierId, 1, now, offerExpiresAt));
      }
      return offers;
    },

    async expirePendingBookings(now, offerExpiresAt) {
      const cancelled = [];
      const offers = [];
      for (const booking of bookings.values()) {
        if (booking.status !== "pending" || booking.paymentClaim || booking.cancellationClaim) continue;
        const expiresAt = booking.expiresAt
          ?? new Date(new Date(booking.createdAt).getTime() + 15 * 60 * 1000).toISOString();
        if (new Date(expiresAt).getTime() > new Date(now).getTime()) continue;
        booking.status = "cancelled";
        for (const ticket of booking.tickets) ticket.status = "cancelled";
        offers.push(...allocateFreedSeats(
          booking.tierId,
          booking.tickets.length,
          now,
          offerExpiresAt,
        ));
        cancelled.push(booking.reference);
      }
      return { cancelled, offers };
    },
  };
}
