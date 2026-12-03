import { DomainError } from "../domain/errors.js";
import { createClock } from "../lib/clock.js";
import {
  requireTicketTokenSecret,
  signTicketToken,
  verifyTicketToken,
} from "../lib/ticketToken.js";

function requireText(value, field) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new DomainError("VALIDATION", `${field} is required`);
  }
  return value.trim();
}

export function createCheckinService(repository, ticketTokenSecret, { clock = createClock() } = {}) {
  requireTicketTokenSecret(ticketTokenSecret);
  return {
    createCode(bookingReference) {
      return signTicketToken(
        bookingReference,
        ticketTokenSecret,
        Math.floor(clock.now().getTime() / 1000),
      );
    },

    async checkIn(code, eventId) {
      const token = requireText(code, "code");
      const selectedEventId = requireText(eventId, "eventId");
      const { bookingReference } = verifyTicketToken(
        token,
        ticketTokenSecret,
        Math.floor(clock.now().getTime() / 1000),
      );
      const result = await repository.checkInBooking(
        bookingReference,
        selectedEventId,
        clock.now().toISOString(),
      );

      if (result.result === "checked_in") {
        return {
          status: "checked_in",
          bookingReference,
          eventTitle: result.eventTitle,
          checkedInAt: result.checkedInAt,
        };
      }
      if (result.result === "duplicate") {
        throw new DomainError(
          "DUPLICATE_SCAN",
          `This booking was already checked in at ${result.checkedInAt}`,
        );
      }
      throw new DomainError("INVALID", "Ticket code is invalid for this event or booking status");
    },
  };
}
