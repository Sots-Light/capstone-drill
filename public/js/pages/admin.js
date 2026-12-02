import * as api from "../api.js";
import { currentUser, setupNavigation } from "../session.js";
import { el, formatDate } from "../ui.js";

const pageStatus = document.querySelector("#admin-status");
const applicationsSection = document.querySelector("#admin-organizers-section");
const applicationsStatus = document.querySelector("#pending-organizers-status");
const applicationsList = document.querySelector("#pending-organizers");

function applicationCard(organizer) {
  const message = el("p", { class: "form-message", role: "status", text: "" });
  const approveButton = el("button", {
    class: "button button-primary",
    type: "button",
    text: "Approve",
  });
  const rejectButton = el("button", {
    class: "button button-secondary",
    type: "button",
    text: "Reject",
  });

  async function updateStatus(status) {
    approveButton.disabled = true;
    rejectButton.disabled = true;
    message.textContent = status === "active" ? "Approving application…" : "Rejecting application…";
    try {
      if (status === "active") {
        await api.approveOrganizer(organizer.id);
      } else {
        await api.rejectOrganizer(organizer.id);
      }
      await loadApplications();
    } catch (error) {
      message.textContent = `Could not update this application: ${error.message}`;
      approveButton.disabled = false;
      rejectButton.disabled = false;
    }
  }

  approveButton.addEventListener("click", () => updateStatus("active"));
  rejectButton.addEventListener("click", () => updateStatus("rejected"));

  return el("li", { class: "booking-card panel" }, [
    el("div", { class: "booking-heading" }, [
      el("div", {}, [
        el("h3", { text: organizer.email }),
        el("p", {
          class: "section-note",
          text: `Application received ${formatDate(organizer.createdAt)}`,
        }),
      ]),
      el("span", { class: "booking-status", text: "pending" }),
    ]),
    el("div", { class: "admin-actions" }, [approveButton, rejectButton]),
    message,
  ]);
}

async function loadApplications() {
  applicationsStatus.textContent = "Loading pending applications…";
  applicationsList.replaceChildren();
  try {
    const applications = await api.listPendingOrganizers();
    applicationsStatus.textContent = applications.length
      ? `${applications.length} pending application${applications.length === 1 ? "" : "s"}`
      : "There are no pending organizer applications.";
    applicationsList.append(...applications.map(applicationCard));
  } catch (error) {
    applicationsStatus.textContent = `Could not load applications: ${error.message}`;
  }
}

await setupNavigation();
try {
  const user = await currentUser();
  if (!user) {
    pageStatus.textContent = "Log in with the admin account to review organizer applications.";
    pageStatus.append(" ", el("a", {
      href: "/login.html?next=%2Fadmin.html",
      text: "Log in",
    }));
  } else if (!user.isAdmin) {
    pageStatus.textContent = "This dashboard is only available to admin accounts.";
  } else {
    pageStatus.textContent = `Signed in as admin: ${user.email}.`;
    applicationsSection.hidden = false;
    await loadApplications();
  }
} catch (error) {
  pageStatus.textContent = `Could not check your account: ${error.message}`;
}
