import { el } from "./ui.js";

const TOKEN_KEY = "ticketdrill-session-token";

export function getToken() {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function endSession() {
  sessionStorage.removeItem(TOKEN_KEY);
}

function saveSession(session) {
  if (!session || typeof session.token !== "string") {
    throw new Error("The server did not return a valid sign-in session");
  }
  sessionStorage.setItem(TOKEN_KEY, session.token);
  return session.user;
}

export async function request(path, { method = "GET", body, authenticated = true } = {}) {
  const headers = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (authenticated && getToken()) {
    headers.authorization = `Bearer ${getToken()}`;
  }
  const response = await fetch(path, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error(`The server returned an unreadable response (${response.status})`);
  }
  if (!response.ok) {
    const apiError = result?.error;
    const error = new Error(apiError?.message ?? `Request failed (${response.status})`);
    error.status = response.status;
    error.code = apiError?.code ?? "REQUEST_FAILED";
    if (response.status === 401 && authenticated) endSession();
    throw error;
  }
  return result;
}

export async function signUp(credentials) {
  const session = await request("/api/auth/signup", {
    method: "POST",
    body: credentials,
    authenticated: false,
  });
  return saveSession(session);
}

export async function logIn(credentials) {
  const session = await request("/api/auth/login", {
    method: "POST",
    body: credentials,
    authenticated: false,
  });
  return saveSession(session);
}

export async function currentUser() {
  if (!getToken()) return null;
  try {
    return await request("/api/auth/me");
  } catch (error) {
    if (error.code === "UNAUTHENTICATED") return null;
    throw error;
  }
}

export async function setupNavigation() {
  const navigation = document.querySelector("#account-nav");
  if (!navigation) return;
  navigation.replaceChildren();

  try {
    const user = await currentUser();
    if (!user) {
      navigation.append(
        el("a", { class: "header-link", href: "/login.html", text: "Log in" }),
        el("a", { class: "header-link", href: "/login.html?mode=signup", text: "Sign up" }),
      );
      return;
    }

    navigation.append(
      el("span", { class: "header-note", text: `${user.email} · ${user.role}` }),
    );
    if (user.isAdmin) {
      navigation.append(el("a", { class: "header-link", href: "/admin.html", text: "Admin" }));
    }
    if (user.role === "attendee") {
      navigation.append(el("a", { class: "header-link", href: "/tickets.html", text: "My tickets" }));
    }
    if (user.role === "organizer") {
      navigation.append(el("a", {
        class: "header-link",
        href: "/organizer.html",
        text: user.status === "pending" ? "Approval pending" : "Organizer dashboard",
      }));
    }
    if (user.role === "staff") {
      navigation.append(el("a", { class: "header-link", href: "/checkin.html", text: "Check in tickets" }));
    }
    navigation.append(el("button", {
      type: "button",
      class: "header-button",
      text: "Log out",
      onclick: () => {
        endSession();
        location.assign("/");
      },
    }));
  } catch (error) {
    navigation.append(el("span", {
      class: "header-note",
      role: "status",
      text: `Could not check your session: ${error.message}`,
    }));
  }
}
