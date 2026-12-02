import { logIn, setupNavigation, signUp } from "../session.js";

const loginForm = document.querySelector("#login-form");
const signupForm = document.querySelector("#signup-form");
const loginMessage = document.querySelector("#login-message");
const signupMessage = document.querySelector("#signup-message");
const nextPath = new URLSearchParams(location.search).get("next");

function destination(user) {
  if (nextPath?.startsWith("/") && !nextPath.startsWith("//")) return nextPath;
  if (user.isAdmin) return "/admin.html";
  if (user.role === "organizer") return "/organizer.html";
  if (user.role === "attendee") return "/tickets.html";
  return "/";
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = loginForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  loginMessage.textContent = "Signing in…";
  try {
    const formData = new FormData(loginForm);
    const user = await logIn({
      email: String(formData.get("email")),
      password: String(formData.get("password")),
    });
    location.assign(destination(user));
  } catch (error) {
    loginMessage.textContent = error.message;
    submit.disabled = false;
  }
});

signupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = signupForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  signupMessage.textContent = "Creating your account…";
  try {
    const formData = new FormData(signupForm);
    const user = await signUp({
      email: String(formData.get("email")),
      password: String(formData.get("password")),
      role: String(formData.get("role")),
    });
    signupMessage.textContent = user.status === "pending"
      ? "Your organizer account is waiting for admin approval."
      : "Account created. Taking you to the next page…";
    location.assign(destination(user));
  } catch (error) {
    signupMessage.textContent = error.message;
    submit.disabled = false;
  }
});

await setupNavigation();
