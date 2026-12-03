import {
  acceptWaitlistOffer,
  cancelBooking,
  getCancellationQuote,
  listBookings,
  listWaitlistOffers,
  pay,
} from "../api.js";
import { currentUser, setupNavigation } from "../session.js";
import { el, formatDate, formatMoney } from "../ui.js";

const status = document.querySelector("#tickets-status");
const bookingsList = document.querySelector("#my-bookings");
const offersList = document.querySelector("#waitlist-offers");
let countdownTimer;

async function loadBookings() {
  clearInterval(countdownTimer);
  status.textContent = "Loading your bookings…";
  bookingsList.replaceChildren();
  offersList.replaceChildren();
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

    const [bookings, offers] = await Promise.all([listBookings(), listWaitlistOffers()]);
    const countdowns = [];
    offersList.append(...offers.map((offer) => {
      const expiryLabel = el("p", { class: "section-note" });
      const offerCountdown = { label: expiryLabel, expiresAt: offer.offerExpiresAt, kind: "offer" };
      countdowns.push(offerCountdown);
      const card = el("li", { class: "booking-card panel" }, [
        el("div", { class: "booking-heading" }, [
          el("div", {}, [
            el("h3", { text: offer.event?.title ?? "Event" }),
            el("p", { class: "section-note", text: `${offer.tier?.name ?? "Ticket tier"} · ${formatDate(offer.offerExpiresAt)}` }),
            expiryLabel,
          ]),
          el("span", { class: "booking-status", text: "offered" }),
        ]),
      ]);
      const button = el("button", {
        type: "button",
        class: "button button-primary",
        text: "Accept offer",
      });
      offerCountdown.button = button;
      const message = el("p", { class: "error-message", role: "status", text: "" });
      button.addEventListener("click", async () => {
        if (Date.parse(offer.offerExpiresAt) <= Date.now()) {
          message.textContent = "This offer has expired.";
          button.disabled = true;
          return;
        }
        button.disabled = true;
        try {
          await acceptWaitlistOffer(offer.id);
          await loadBookings();
        } catch (error) {
          message.textContent = error.message;
          button.disabled = false;
        }
      });
      card.append(button, message);
      return card;
    }));
    if (bookings.length === 0) {
      status.textContent = offers.length ? "Accept an offer to create a pending booking." : "You do not have any bookings yet.";
      startCountdowns(countdowns);
      return;
    }

    status.textContent = `${bookings.length} booking${bookings.length === 1 ? "" : "s"}`;
    bookingsList.append(...bookings.map((booking) => {
      const card = el("li", { class: "booking-card panel" }, [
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
            el("span", {
              class: "section-note",
              text: `Status: ${ticket.status === "valid" && booking.status === "checked_in" ? "checked in" : ticket.status}`,
            }),
          ]))),
      ]);
      if (booking.checkedInAt) {
        card.append(el("p", {
          class: "section-note",
          text: `Checked in at ${formatDate(booking.checkedInAt)}`,
        }));
      }

      if (booking.checkinCode) {
        const qrImage = el("img", {
          class: "ticket-qr-image",
          alt: `Entry QR code for booking ${booking.reference}`,
        });
        const qrSection = el("section", { class: "ticket-qr", "aria-label": "Entry QR code" }, [
          el("h3", { text: "Entry QR code" }),
          el("p", {
            class: "section-note",
            text: "Show this code to event staff. It covers all currently valid tickets in this booking.",
          }),
          qrImage,
        ]);
        try {
          const qr = globalThis.qrcode(0, "M");
          qr.addData(booking.checkinCode, "Byte");
          qr.make();
          qrImage.src = qr.createDataURL(6, 24);
        } catch (error) {
          qrSection.append(el("p", {
            class: "error-message",
            role: "alert",
            text: `Could not create the QR code: ${error.message}`,
          }));
        }
        card.append(qrSection);
      }

      if (booking.status === "pending") {
        const holdLabel = el("p", { class: "section-note" });
        const holdCountdown = booking.expiresAt
          ? { label: holdLabel, expiresAt: booking.expiresAt, kind: "booking" }
          : undefined;
        if (holdCountdown) countdowns.push(holdCountdown);
        card.append(holdLabel);
        const payButton = el("button", {
          type: "button",
          class: "button button-primary",
          text: `Pay ${formatMoney(booking.amountInKobo)}`,
        });
        if (holdCountdown) holdCountdown.button = payButton;
        const cancelButton = el("button", {
          type: "button",
          class: "button button-secondary",
          text: "Cancel booking",
        });
        const message = el("p", { class: "error-message", role: "status", text: "" });
        payButton.addEventListener("click", async () => {
          payButton.disabled = true;
          try {
            await pay(booking.reference, "mock-card-approved");
            await loadBookings();
          } catch (error) {
            message.textContent = error.message;
            payButton.disabled = false;
          }
        });
        addCancellationFlow(cancelButton, booking, message);
        card.append(payButton, cancelButton, message);
      } else if (booking.status === "paid") {
        const cancelButton = el("button", {
          type: "button",
          class: "button button-secondary",
          text: "Check cancellation refund",
        });
        const message = el("p", { class: "error-message", role: "status", text: "" });
        addCancellationFlow(cancelButton, booking, message);
        card.append(cancelButton, message);
      }
      return card;
    }));
    startCountdowns(countdowns);
  } catch (error) {
    status.textContent = `Could not load your bookings: ${error.message}`;
    if (error.code === "UNAUTHENTICATED") {
      status.append(" ", el("a", { href: "/login.html?next=%2Ftickets.html", text: "Log in" }));
    }
  }
}

function startCountdowns(countdowns) {
  if (countdowns.length === 0) return;
  const update = () => {
    for (const countdown of countdowns) {
      const remaining = Math.max(0, Date.parse(countdown.expiresAt) - Date.now());
      if (countdown.button && remaining <= 0) countdown.button.disabled = true;
      const minutes = Math.floor(remaining / 60_000);
      const seconds = Math.floor((remaining % 60_000) / 1_000);
      countdown.label.textContent = countdown.kind === "offer"
        ? remaining > 0
          ? `Accept within ${minutes}:${String(seconds).padStart(2, "0")}.`
          : "Offer window ended; the seat will be offered to the next person."
        : remaining > 0
          ? `Payment hold: ${minutes}:${String(seconds).padStart(2, "0")} remaining.`
          : "Payment hold expired; this booking will be cancelled shortly.";
    }
  };
  update();
  countdownTimer = setInterval(update, 1000);
}

function addCancellationFlow(button, booking, message) {
  let quote;
  button.addEventListener("click", async () => {
    message.textContent = "";
    button.disabled = true;
    try {
      if (!quote) {
        quote = await getCancellationQuote(booking.reference);
        message.textContent = `Refund: ${quote.percentage}% (${formatMoney(quote.amountInKobo)}). Select again to confirm cancellation.`;
        button.textContent = "Confirm cancellation";
        button.disabled = false;
        return;
      }
      await cancelBooking(booking.reference);
      await loadBookings();
    } catch (error) {
      message.textContent = error.message;
      button.disabled = false;
    }
  });
}

await setupNavigation();
await loadBookings();
