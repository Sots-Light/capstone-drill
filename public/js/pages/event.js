import * as api from "../api.js";
import { currentUser, setupNavigation } from "../session.js";
import { clear, el, formatDate, formatMoney } from "../ui.js";

const page = document.querySelector("#page");
const eventId = new URLSearchParams(location.search).get("id");
let signedInUser;

function showPageError(message) {
  clear(page);
  page.append(
    el("p", { class: "error-message", role: "alert", text: message }),
    el("a", { class: "text-link", href: "/", text: "Back to events" }),
  );
}

function signInMessage() {
  if (!signedInUser) {
    const next = encodeURIComponent(location.pathname + location.search);
    return el("div", { class: "sign-in-prompt" }, [
      el("p", { text: "Sign in with an attendee account to book tickets or join a waitlist." }),
      el("a", {
        class: "button button-primary button-link",
        href: `/login.html?next=${next}`,
        text: "Log in to continue",
      }),
    ]);
  }
  return el("p", {
    class: "section-note",
    text: signedInUser.status === "pending"
      ? "Your organizer account is waiting for admin approval; attendee accounts can book tickets."
      : "Ticket booking is available to attendee accounts.",
  });
}

async function showEvent(notice = "") {
  clear(page);
  page.append(el("p", { class: "status", role: "status", text: "Loading event…" }));

  let event;
  try {
    [{ event }, signedInUser] = await Promise.all([
      api.getEvent(eventId),
      currentUser(),
    ]);
  } catch (error) {
    showPageError(error.code === "NOT_FOUND"
      ? "We could not find that event."
      : `Could not load the event: ${error.message}`);
    return;
  }

  document.title = `${event.title} | TicketDrill`;
  const canBook = signedInUser?.role === "attendee";
  page.replaceChildren(
    el("a", { class: "back-link", href: "/", text: "← All events" }),
    el("section", { class: "event-hero" }, [
      el("p", { class: "eyebrow", text: `${event.city} · ${event.venue}` }),
      el("h1", { text: event.title }),
      el("p", { class: "event-date hero-date", text: formatDate(event.startsAt) }),
    ]),
    el("p", { id: "notice", class: "error-message", role: "alert", text: notice }),
    el("section", { "aria-labelledby": "tickets-heading" }, [
      el("div", { class: "section-heading" }, [
        el("h2", { id: "tickets-heading", text: "Choose your tickets" }),
        el("p", { class: "section-note", text: "Add each ticket holder’s name before checkout." }),
      ]),
      !canBook && event.tiers.length > 0 ? signInMessage() : null,
      el("ul", { class: "tier-list" }, event.tiers.map((tier) =>
        tierCard(event, tier, canBook))),
    ]),
    el("section", {
      id: "checkout",
      class: "checkout-panel",
      "aria-live": "polite",
      "aria-labelledby": "checkout-heading",
    }),
  );
}

function tierCard(event, tier, canBook) {
  const soldOut = tier.seatsLeft === 0;
  const maximumQuantity = Math.min(10, tier.seatsLeft);
  const quantityId = `quantity-${tier.id}`;
  if (!canBook || soldOut) {
    if (soldOut && canBook) {
      const firstName = el("input", { name: "firstName", autocomplete: "given-name", required: true });
      const lastName = el("input", { name: "lastName", autocomplete: "family-name", required: true });
      const error = el("p", { class: "error-message", role: "alert", text: "" });
      const button = el("button", {
        type: "submit",
        class: "button button-secondary",
        text: "Join waitlist",
      });
      const form = el("form", { class: "tier-form" }, [
        el("p", { class: "section-note", text: "Join the queue for one ticket. We’ll offer it to you if a seat opens." }),
        el("div", { class: "name-fields" }, [
          el("div", { class: "field" }, [
            el("label", { for: `waitlist-first-${tier.id}`, text: "First name" }),
            Object.assign(firstName, { id: `waitlist-first-${tier.id}` }),
          ]),
          el("div", { class: "field" }, [
            el("label", { for: `waitlist-last-${tier.id}`, text: "Last name" }),
            Object.assign(lastName, { id: `waitlist-last-${tier.id}` }),
          ]),
        ]),
        error,
        button,
      ]);
      form.addEventListener("submit", async (submitEvent) => {
        submitEvent.preventDefault();
        button.disabled = true;
        error.textContent = "";
        try {
          await api.joinWaitlist({
            tierId: tier.id,
            firstName: firstName.value.trim(),
            lastName: lastName.value.trim(),
          });
          button.textContent = "Joined waitlist";
        } catch (requestError) {
          error.textContent = requestError.message;
          button.disabled = false;
        }
      });
      return el("li", { class: "tier-card tier-soldout" }, [
        el("div", { class: "tier-summary" }, [
          el("div", {}, [
            el("h3", { text: tier.name }),
            el("p", { class: "tier-price", text: formatMoney(tier.priceInKobo) }),
          ]),
          el("span", { class: "badge badge-soldout", text: "Sold out" }),
        ]),
        form,
      ]);
    }
    return el("li", { class: `tier-card${soldOut ? " tier-soldout" : ""}` }, [
      el("div", { class: "tier-summary" }, [
        el("div", {}, [
          el("h3", { text: tier.name }),
          el("p", { class: "tier-price", text: formatMoney(tier.priceInKobo) }),
        ]),
        soldOut
          ? el("span", { class: "badge badge-soldout", text: "Sold out" })
          : el("span", { class: "availability", text: `${tier.seatsLeft} available` }),
      ]),
    ]);
  }

  const attendeeFields = el("div", { class: "attendee-fields" });
  const error = el("p", { class: "error-message", role: "alert", text: "" });
  const submit = el("button", {
    type: "submit",
    class: "button button-primary",
    text: "Continue to checkout",
  });
  const quantity = el("input", {
    id: quantityId,
    name: "quantity",
    type: "number",
    min: 1,
    max: maximumQuantity,
    value: 1,
    required: true,
  });

  function renderAttendeeFields(count) {
    clear(attendeeFields);
    for (let index = 0; index < count; index += 1) {
      const firstId = `tier-${tier.id}-attendee-${index + 1}-first`;
      const lastId = `tier-${tier.id}-attendee-${index + 1}-last`;
      attendeeFields.append(
        el("fieldset", { class: "attendee-fieldset" }, [
          el("legend", { text: `Ticket ${index + 1} attendee` }),
          el("div", { class: "name-fields" }, [
            el("div", { class: "field" }, [
              el("label", { for: firstId, text: "First name" }),
              el("input", {
                id: firstId,
                name: `firstName-${index}`,
                autocomplete: "given-name",
                required: true,
              }),
            ]),
            el("div", { class: "field" }, [
              el("label", { for: lastId, text: "Last name" }),
              el("input", {
                id: lastId,
                name: `lastName-${index}`,
                autocomplete: "family-name",
                required: true,
              }),
            ]),
          ]),
        ]),
      );
    }
  }

  renderAttendeeFields(1);
  quantity.addEventListener("input", () => {
    const count = Number(quantity.value);
    if (Number.isInteger(count) && count >= 1 && count <= maximumQuantity) {
      renderAttendeeFields(count);
      error.textContent = "";
    }
  });

  const form = el("form", { class: "tier-form" }, [
    el("div", { class: "tier-summary" }, [
      el("div", {}, [
        el("h3", { text: tier.name }),
        el("p", { class: "tier-price", text: formatMoney(tier.priceInKobo) }),
      ]),
      el("span", { class: "availability", text: `${tier.seatsLeft} available` }),
    ]),
    el("div", { class: "quantity-row" }, [
      el("label", { for: quantityId, text: "Number of tickets" }),
      quantity,
      el("span", {
        class: "section-note",
        text: `Maximum ${maximumQuantity} per booking`,
      }),
    ]),
    attendeeFields,
    error,
    submit,
  ]);

  form.addEventListener("submit", async (submitEvent) => {
    submitEvent.preventDefault();
    const count = Number(quantity.value);
    if (!Number.isInteger(count) || count < 1 || count > maximumQuantity) {
      error.textContent = `Choose between 1 and ${maximumQuantity} tickets.`;
      return;
    }
    const formData = new FormData(form);
    const tickets = Array.from({ length: count }, (_, index) => ({
      firstName: String(formData.get(`firstName-${index}`) ?? "").trim(),
      lastName: String(formData.get(`lastName-${index}`) ?? "").trim(),
    }));
    if (tickets.some((ticket) => !ticket.firstName || !ticket.lastName)) {
      error.textContent = "Enter a first and last name for every ticket.";
      return;
    }

    error.textContent = "";
    submit.disabled = true;
    try {
      const booking = await api.createBooking({ tierId: tier.id, tickets });
      showCheckout(event, tier, booking);
    } catch (requestError) {
      if (requestError.code === "SOLD_OUT") {
        await showEvent(`${requestError.message}. Availability has been refreshed.`);
      } else {
        error.textContent = requestError.code === "UNAUTHENTICATED"
          ? "Your session ended. Log in again before booking."
          : requestError.message;
        submit.disabled = false;
      }
    }
  });

  return el("li", { class: "tier-card" }, [form]);
}

function showCheckout(event, tier, booking) {
  const checkout = document.querySelector("#checkout");
  clear(checkout);
  checkout.classList.add("checkout-active");

  const error = el("p", { class: "error-message", role: "alert", text: "" });
  const choiceId = "mock-payment-result";
  const paymentChoice = el("select", { id: choiceId, name: "paymentChoice" }, [
    el("option", { value: "mock-card-approved", text: "Test payment — approved" }),
    el("option", { value: "mock-card-declined", text: "Test payment — declined" }),
  ]);
  const payButton = el("button", {
    type: "submit",
    class: "button button-primary",
    text: `Pay ${formatMoney(booking.amountInKobo)}`,
  });
  const paymentForm = el("form", { class: "payment-form" }, [
    el("div", { class: "field" }, [
      el("label", { for: choiceId, text: "Mock payment result" }),
      paymentChoice,
    ]),
    payButton,
  ]);

  paymentForm.addEventListener("submit", async (submitEvent) => {
    submitEvent.preventDefault();
    payButton.disabled = true;
    error.textContent = "";
    try {
      const paidBooking = await api.pay(booking.reference, paymentChoice.value);
      showConfirmation(event, tier, paidBooking);
    } catch (paymentError) {
      error.textContent = paymentError.code === "PAYMENT_DECLINED"
        ? "The test payment was declined. Choose the approved test option or try again."
        : `Payment failed: ${paymentError.message}`;
      payButton.disabled = false;
    }
  });

  checkout.append(
    el("p", { class: "eyebrow", text: "Almost there" }),
    el("h2", { id: "checkout-heading", text: "Complete your booking" }),
    el("p", {
      class: "checkout-description",
      text: `${booking.tickets.length} ticket${booking.tickets.length === 1 ? "" : "s"} · ${tier.name} · ${event.title}`,
    }),
    el("ul", { class: "checkout-attendees" }, booking.tickets.map((ticket) =>
      el("li", { text: `${ticket.firstName} ${ticket.lastName}` }))),
    el("p", { class: "checkout-total", text: `Total ${formatMoney(booking.amountInKobo)}` }),
    paymentForm,
    error,
    el("p", { class: "fine-print", text: "Demo only. No real card details or money are used." }),
  );
  checkout.scrollIntoView({ behavior: "smooth", block: "start" });
}

function showConfirmation(event, tier, booking) {
  clear(page);
  page.append(
    el("section", { class: "confirmation-card" }, [
      el("p", { class: "eyebrow", text: "Booking complete" }),
      el("h1", { text: "You’re all set." }),
      el("p", { class: "lead", text: `${event.title} · ${formatDate(event.startsAt)}` }),
      el("p", {
        class: "checkout-total",
        text: `Paid ${formatMoney(booking.amountInKobo)} · ${tier.name}`,
      }),
      el("p", { class: "booking-reference", text: `Booking reference: ${booking.reference}` }),
      el("h2", { text: "Tickets and attendees" }),
      el("ul", { class: "confirmation-tickets" }, booking.tickets.map((ticket) =>
        el("li", { class: "confirmation-ticket" }, [
          el("span", { class: "ticket-holder", text: `${ticket.firstName} ${ticket.lastName}` }),
          el("span", { class: "ticket-id", text: `Ticket ID: ${ticket.id}` }),
        ]))),
      el("p", {
        class: "fine-print",
        text: "This confirmation is part of a mock-payment learning demo. No real payment was taken.",
      }),
      el("a", { class: "button button-primary button-link", href: "/tickets.html", text: "View my tickets" }),
    ]),
  );
}

await setupNavigation();
if (!eventId) {
  showPageError("No event was selected.");
} else {
  await showEvent();
}
