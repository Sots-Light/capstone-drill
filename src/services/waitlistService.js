import { DomainError } from "../domain/errors.js";
import { newId, newReference } from "../domain/ids.js";
import { PENDING_BOOKING_MILLISECONDS, WAITLIST_OFFER_MILLISECONDS } from "../domain/lifecycleTiming.js";
import { createClock } from "../lib/clock.js";

function requireText(value, field) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new DomainError("VALIDATION", `${field} is required`);
  }
  return value.trim();
}

export function createWaitlistService(repository, { clock = createClock() } = {}) {
  const timestamp = () => clock.now().toISOString();
  const offerExpiry = (from) => new Date(new Date(from).getTime() + WAITLIST_OFFER_MILLISECONDS).toISOString();

  return {
    async join(userId, input) {
      const attendeeId = requireText(userId, "userId");
      if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new DomainError("VALIDATION", "Waitlist entry must be an object");
      }
      const tierId = requireText(input.tierId, "tierId");
      const firstName = requireText(input.firstName, "firstName");
      const lastName = requireText(input.lastName, "lastName");
      const tier = await repository.getTier(tierId);
      if (!tier) throw new DomainError("NOT_FOUND", "Ticket tier not found");
      const event = await repository.getEvent(tier.eventId);
      if (!event) throw new DomainError("NOT_FOUND", "Event not found");
      if (event.status !== "published") throw new DomainError("INVALID_STATE", "Waitlists are only available for published events");

      const result = await repository.joinWaitlist({
        id: newId(),
        tierId,
        userId: attendeeId,
        firstName,
        lastName,
        status: "waiting",
        createdAt: timestamp(),
      });
      if (result.result === "not_found") throw new DomainError("NOT_FOUND", "Ticket tier not found");
      if (result.result === "not_sold_out") throw new DomainError("NOT_SOLD_OUT", "Join the waitlist when this tier is sold out");
      if (result.result === "already_on_waitlist") {
        throw new DomainError("ALREADY_ON_WAITLIST", "You already have an active entry for this tier");
      }
      return result.entry;
    },

    async listOffers(userId) {
      return repository.listWaitlistOffers(requireText(userId, "userId"));
    },

    async accept(userId, entryId) {
      const attendeeId = requireText(userId, "userId");
      const waitlistId = requireText(entryId, "entryId");
      const offers = await repository.listWaitlistOffers(attendeeId);
      const offer = offers.find((entry) => entry.id === waitlistId);
      if (!offer) {
        const result = await repository.acceptWaitlistOffer(waitlistId, attendeeId, {}, timestamp());
        if (result.result === "expired") throw new DomainError("OFFER_EXPIRED", "This waitlist offer has expired");
        throw new DomainError("NOT_FOUND", "Waitlist offer not found");
      }
      const tier = await repository.getTier(offer.tierId);
      if (!tier) throw new DomainError("NOT_FOUND", "Ticket tier not found");
      const now = timestamp();
      const expiresAt = new Date(clock.now().getTime() + PENDING_BOOKING_MILLISECONDS).toISOString();
      let reference;
      do {
        reference = newReference();
      } while (await repository.getBookingByReference(reference));
      const booking = {
        id: newId(),
        reference,
        bookedBy: attendeeId,
        tierId: offer.tierId,
        status: "pending",
        createdAt: now,
        expiresAt,
        amountInKobo: tier.priceInKobo,
        refundedAmountInKobo: 0,
        tickets: [{
          id: newId(),
          firstName: offer.firstName,
          lastName: offer.lastName,
          holderName: `${offer.firstName} ${offer.lastName}`,
          priceInKobo: tier.priceInKobo,
          status: "valid",
          issuedAt: now,
          usedAt: null,
        }],
      };
      const result = await repository.acceptWaitlistOffer(waitlistId, attendeeId, booking, now);
      if (result.result === "expired") throw new DomainError("OFFER_EXPIRED", "This waitlist offer has expired");
      if (result.result !== "accepted") throw new DomainError("NOT_FOUND", "Waitlist offer not found");
      return result.booking;
    },

    async expireOffers() {
      const now = timestamp();
      return repository.expireWaitlistOffers(now, offerExpiry(now));
    },
  };
}
