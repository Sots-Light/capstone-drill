import * as api from "../api.js";
import { currentUser, setupNavigation } from "../session.js";
import { el, formatDate, formatMoney } from "../ui.js";

const pageStatus = document.querySelector("#organizer-status");
const createSection = document.querySelector("#create-event-section");
const eventsSection = document.querySelector("#organizer-events-section");
const createForm = document.querySelector("#create-event-form");
const createMessage = document.querySelector("#create-event-message");
const eventsStatus = document.querySelector("#events-status");
const eventsList = document.querySelector("#organizer-events");

function showActionError(target, error) {
  target.textContent = `Could not complete that action: ${error.message}`;
}

function eventCard(event) {
  const actionMessage = el("p", { class: "form-message", role: "alert", text: "" });
  const tiers = event.tiers.length
    ? el("ul", { class: "tier-summary-list" }, event.tiers.map((tier) =>
      el("li", {
        text: `${tier.name} · ${formatMoney(tier.priceInKobo)} · ${tier.capacity} total · ${tier.sold} sold`,
      })))
    : el("p", { class: "section-note", text: "Add at least one ticket tier before publishing." });
  const cardChildren = [
    el("div", { class: "booking-heading" }, [
      el("div", {}, [
        el("h3", { text: event.title }),
        el("p", {
          class: "section-note",
          text: `${event.city} · ${event.venue || "Venue to be announced"} · ${formatDate(event.startsAt)}`,
        }),
      ]),
      el("span", { class: "booking-status", text: event.status }),
    ]),
    tiers,
  ];

  if (event.status === "draft") {
    const tierForm = el("form", { class: "tier-create-form form-grid" }, [
      el("div", { class: "field" }, [
        el("label", { for: `tier-name-${event.id}`, text: "Ticket tier name" }),
        el("input", { id: `tier-name-${event.id}`, name: "name", required: true }),
      ]),
      el("div", { class: "field" }, [
        el("label", { for: `tier-price-${event.id}`, text: "Price (₦)" }),
        el("input", {
          id: `tier-price-${event.id}`,
          name: "price",
          type: "number",
          min: "0.01",
          step: "0.01",
          required: true,
        }),
      ]),
      el("div", { class: "field" }, [
        el("label", { for: `tier-capacity-${event.id}`, text: "Capacity" }),
        el("input", {
          id: `tier-capacity-${event.id}`,
          name: "capacity",
          type: "number",
          min: "1",
          step: "1",
          required: true,
        }),
      ]),
      el("button", { class: "button button-secondary", type: "submit", text: "Add ticket tier" }),
    ]);
    tierForm.addEventListener("submit", async (submitEvent) => {
      submitEvent.preventDefault();
      const button = tierForm.querySelector('button[type="submit"]');
      button.disabled = true;
      try {
        const values = new FormData(tierForm);
        const priceInKobo = Math.round(Number(values.get("price")) * 100);
        const capacity = Number(values.get("capacity"));
        if (!Number.isSafeInteger(priceInKobo) || priceInKobo < 1) {
          throw new Error("Enter a valid ticket price.");
        }
        if (!Number.isSafeInteger(capacity) || capacity < 1) {
          throw new Error("Capacity must be a positive whole number.");
        }
        await api.addTier(event.id, {
          name: String(values.get("name")).trim(),
          priceInKobo,
          capacity,
        });
        await loadEvents();
      } catch (error) {
        showActionError(actionMessage, error);
        button.disabled = false;
      }
    });
    cardChildren.push(tierForm);

    if (event.tiers.length > 0) {
      const publishButton = el("button", {
        type: "button",
        class: "button button-primary",
        text: "Publish event",
      });
      publishButton.addEventListener("click", async () => {
        publishButton.disabled = true;
        try {
          await api.publishEvent(event.id);
          await loadEvents();
        } catch (error) {
          showActionError(actionMessage, error);
          publishButton.disabled = false;
        }
      });
      cardChildren.push(publishButton);
    }
  } else {
    const unpublishButton = el("button", {
      type: "button",
      class: "button button-secondary",
      text: "Unpublish event",
    });
    unpublishButton.addEventListener("click", async () => {
      unpublishButton.disabled = true;
      try {
        await api.unpublishEvent(event.id);
        await loadEvents();
      } catch (error) {
        showActionError(actionMessage, error);
        unpublishButton.disabled = false;
      }
    });
    cardChildren.push(unpublishButton);
  }
  cardChildren.push(actionMessage);

  return el("li", { class: "booking-card panel organizer-event" }, cardChildren);
}

async function loadEvents() {
  eventsStatus.textContent = "Loading your events…";
  eventsList.replaceChildren();
  try {
    const events = await api.listOrganizerEvents();
    eventsStatus.textContent = events.length
      ? `${events.length} event${events.length === 1 ? "" : "s"}`
      : "You have not created any events yet.";
    eventsList.append(...events.map(eventCard));
  } catch (error) {
    showActionError(eventsStatus, error);
  }
}

createForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = createForm.querySelector('button[type="submit"]');
  button.disabled = true;
  createMessage.textContent = "Saving your draft…";
  try {
    const values = new FormData(createForm);
    const startsAt = new Date(String(values.get("startsAt")));
    if (Number.isNaN(startsAt.getTime())) throw new Error("Choose a valid event date and time.");
    await api.createEvent({
      title: String(values.get("title")).trim(),
      city: String(values.get("city")).trim(),
      venue: String(values.get("venue")).trim(),
      startsAt: startsAt.toISOString(),
    });
    createForm.reset();
    createMessage.textContent = "Draft event saved. Add a ticket tier below to publish it.";
    await loadEvents();
  } catch (error) {
    showActionError(createMessage, error);
  } finally {
    button.disabled = false;
  }
});

await setupNavigation();
try {
  const user = await currentUser();
  if (!user) {
    pageStatus.textContent = "Log in with an approved organizer account to manage events.";
    pageStatus.append(" ", el("a", { href: "/login.html?next=%2Forganizer.html", text: "Log in" }));
  } else if (user.role !== "organizer") {
    pageStatus.textContent = "This dashboard is only available to organizer accounts.";
  } else if (user.status === "pending") {
    pageStatus.textContent = "Your organizer application is waiting for admin approval.";
  } else {
    pageStatus.textContent = `Signed in as ${user.email}.`;
    createSection.hidden = false;
    eventsSection.hidden = false;
    await loadEvents();
  }
} catch (error) {
  pageStatus.textContent = `Could not check your account: ${error.message}`;
}
