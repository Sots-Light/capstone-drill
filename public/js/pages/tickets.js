import { listBookings } from "../api.js";
import { currentUser, setupNavigation } from "../session.js";
import { el, formatDate, formatMoney } from "../ui.js";

const status = document.querySelector("#tickets-status");
const bookingsList = document.querySelector("#my-bookings");

async function loadBookings() {
  status.textContent = "Loading your bookings…";
  try {
    const user = await currentUser();
    if (!user) {
      status.textContent = "Log in as an attendee to view your tickets.";
      status.append(" ", el("a", { href: "/login.html?next=%2Ftickets.html", text: "Log in" }));
      return;
    }
    if (user.role !== "attendee") {
      status.textContent = "My tickets is available to attendee accounts.";
      return;
    }

    const bookings = await listBookings();
    if (bookings.length === 0) {
      status.textContent = "You do not have any bookings yet.";
      return;
    }

    status.textContent = `${bookings.length} booking${bookings.length === 1 ? "" : "s"}`;
    bookingsList.append(...bookings.map((booking) => el("li", {
      class: "booking-card panel",
    }, [
      el("div", { class: "booking-heading" }, [
        el("div", {}, [
          el("h2", { text: booking.event?.title ?? "Event no longer available" }),
          el("p", {
            class: "section-note",
            text: booking.event
              ? `${booking.event.city} · ${formatDate(booking.event.startsAt)}`
              : "Event details are unavailable",
          }),
        ]),
        el("span", { class: "booking-status", text: booking.status }),
      ]),
      el("p", {
        class: "checkout-description",
        text: `${booking.tier?.name ?? "Ticket tier"} · ${formatMoney(booking.amountInKobo)}`,
      }),
      el("p", { class: "booking-reference", text: `Booking reference: ${booking.reference}` }),
      el("ul", { class: "confirmation-tickets" }, booking.tickets.map((ticket) =>
        el("li", { class: "confirmation-ticket" }, [
          el("span", { class: "ticket-holder", text: `${ticket.firstName} ${ticket.lastName}` }),
          el("span", { class: "ticket-id", text: `Ticket ID: ${ticket.id}` }),
          el("span", { class: "section-note", text: `Status: ${ticket.status}` }),
        ]))),
    ])));
  } catch (error) {
    status.textContent = `Could not load your bookings: ${error.message}`;
    if (error.code === "UNAUTHENTICATED") {
      status.append(" ", el("a", { href: "/login.html?next=%2Ftickets.html", text: "Log in" }));
    }
  }
}

await setupNavigation();
await loadBookings();
