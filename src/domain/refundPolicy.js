import { DomainError } from "./errors.js";

const DAY_IN_MILLISECONDS = 24 * 60 * 60 * 1000;

function validDate(value, field) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new DomainError("VALIDATION", `${field} must be a valid date`);
  }
  return date;
}

export function calculateRefund({ amountInKobo, startsAt, now }) {
  if (!Number.isSafeInteger(amountInKobo) || amountInKobo < 0) {
    throw new DomainError("VALIDATION", "Refund amount must be a non-negative whole number of kobo");
  }

  const eventStart = validDate(startsAt, "startsAt");
  const currentTime = validDate(now, "now");
  const timeUntilEvent = eventStart.getTime() - currentTime.getTime();
  if (timeUntilEvent <= 0) {
    throw new DomainError("EVENT_STARTED", "A booking cannot be cancelled after the event has started");
  }

  const percentage = timeUntilEvent >= 7 * DAY_IN_MILLISECONDS
    ? 100
    : timeUntilEvent >= 2 * DAY_IN_MILLISECONDS
      ? 50
      : 0;
  const refundAmountInKobo = percentage === 100
    ? amountInKobo
    : percentage === 50
      ? Math.floor(amountInKobo / 2)
      : 0;
  return {
    amountInKobo: refundAmountInKobo,
    percentage,
  };
}
