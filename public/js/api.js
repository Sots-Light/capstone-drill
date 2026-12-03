import { request } from "./session.js";

export async function listEvents({
  q = "",
  city = "",
  from,
  to,
  maxPriceInKobo,
  onlyAvailable = false,
  sort = "date",
} = {}) {
  const query = new URLSearchParams();
  if (q) query.set("q", q);
  if (city) query.set("city", city);
  if (from) query.set("from", from);
  if (to) query.set("to", to);
  if (maxPriceInKobo !== undefined) query.set("maxPriceInKobo", String(maxPriceInKobo));
  if (onlyAvailable) query.set("onlyAvailable", "true");
  query.set("sortBy", sort);

  const summaries = await request(`/api/events?${query}`, { authenticated: false });
  return { events: summaries };
}

export async function getEvent(eventId) {
  return { event: await request(`/api/events/${encodeURIComponent(eventId)}`, { authenticated: false }) };
}

export function createBooking(input) {
  return request("/api/bookings", { method: "POST", body: input });
}

export function pay(reference, paymentToken) {
  return request(`/api/bookings/${encodeURIComponent(reference)}/pay`, {
    method: "POST",
    body: { paymentToken },
  });
}

export async function listBookings() {
  return request("/api/bookings");
}

export function getCancellationQuote(reference) {
  return request(`/api/bookings/${encodeURIComponent(reference)}/cancellation-quote`);
}

export function cancelBooking(reference) {
  return request(`/api/bookings/${encodeURIComponent(reference)}/cancel`, { method: "POST" });
}

export function joinWaitlist(input) {
  return request("/api/waitlist", { method: "POST", body: input });
}

export function listWaitlistOffers() {
  return request("/api/waitlist/offers");
}

export function acceptWaitlistOffer(entryId) {
  return request(`/api/waitlist/${encodeURIComponent(entryId)}/accept`, { method: "POST" });
}

export function checkinTicket(code, eventId) {
  return request("/api/checkin", {
    method: "POST",
    body: { code, eventId },
  });
}

export async function listOrganizerEvents() {
  return request("/api/organizer/events");
}

export function listPendingOrganizers() {
  return request("/api/admin/organizers");
}

export function approveOrganizer(userId) {
  return request(`/api/admin/organizers/${encodeURIComponent(userId)}/approve`, {
    method: "POST",
  });
}

export function rejectOrganizer(userId) {
  return request(`/api/admin/organizers/${encodeURIComponent(userId)}/reject`, {
    method: "POST",
  });
}

export function createEvent(input) {
  return request("/api/events", { method: "POST", body: input });
}

export function addTier(eventId, input) {
  return request(`/api/events/${encodeURIComponent(eventId)}/tiers`, {
    method: "POST",
    body: input,
  });
}

export function publishEvent(eventId) {
  return request(`/api/events/${encodeURIComponent(eventId)}/publish`, {
    method: "POST",
  });
}

export function unpublishEvent(eventId) {
  return request(`/api/events/${encodeURIComponent(eventId)}/unpublish`, {
    method: "POST",
  });
}
