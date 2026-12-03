import { checkinTicket, listEvents } from "../api.js";
import { currentUser, setupNavigation } from "../session.js";
import { el } from "../ui.js";

const pageStatus = document.querySelector("#checkin-page-status");
const panel = document.querySelector("#checkin-panel");
const eventSelect = document.querySelector("#checkin-event");
const codeInput = document.querySelector("#checkin-code");
const form = document.querySelector("#checkin-form");
const submitButton = document.querySelector("#checkin-submit");
const result = document.querySelector("#checkin-result");
const video = document.querySelector("#checkin-camera");
const startCameraButton = document.querySelector("#camera-start");
const stopCameraButton = document.querySelector("#camera-stop");
let cameraStream;
let cameraActive = false;

function stopCamera() {
  cameraActive = false;
  cameraStream?.getTracks().forEach((track) => track.stop());
  cameraStream = undefined;
  video.srcObject = null;
  video.hidden = true;
  startCameraButton.hidden = false;
  stopCameraButton.hidden = true;
}

async function submitCode() {
  result.textContent = "";
  submitButton.disabled = true;
  try {
    const response = await checkinTicket(codeInput.value.trim(), eventSelect.value);
    result.textContent = `Checked in booking ${response.bookingReference} for ${response.eventTitle} at ${new Date(response.checkedInAt).toLocaleString()}.`;
    result.className = "form-message success-message";
    codeInput.value = "";
  } catch (error) {
    result.textContent = `${error.code ?? "ERROR"}: ${error.message}`;
    result.className = "form-message error-message";
  } finally {
    submitButton.disabled = false;
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void submitCode();
});

startCameraButton.addEventListener("click", async () => {
  if (!("BarcodeDetector" in globalThis) || !navigator.mediaDevices?.getUserMedia) {
    result.textContent = "Camera QR scanning is not supported here. Paste a code or use a scanner that types into the code field.";
    result.className = "form-message error-message";
    return;
  }

  startCameraButton.disabled = true;
  result.textContent = "Requesting camera access…";
  try {
    const detector = new BarcodeDetector({ formats: ["qr_code"] });
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    video.srcObject = cameraStream;
    video.hidden = false;
    startCameraButton.hidden = true;
    stopCameraButton.hidden = false;
    await video.play();
    cameraActive = true;
    result.textContent = "Point the camera at a ticket QR code.";
    result.className = "form-message";

    const scanFrame = async () => {
      if (!cameraActive) return;
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        requestAnimationFrame(scanFrame);
        return;
      }
      try {
        const [match] = await detector.detect(video);
        if (match?.rawValue) {
          codeInput.value = match.rawValue;
          stopCamera();
          await submitCode();
          return;
        }
      } catch (error) {
        stopCamera();
        result.textContent = `Camera scan failed: ${error.message}`;
        result.className = "form-message error-message";
        return;
      }
      requestAnimationFrame(scanFrame);
    };
    requestAnimationFrame(scanFrame);
  } catch (error) {
    stopCamera();
    result.textContent = `Could not start the camera: ${error.message}`;
    result.className = "form-message error-message";
  } finally {
    startCameraButton.disabled = false;
  }
});

stopCameraButton.addEventListener("click", () => {
  stopCamera();
  result.textContent = "Camera stopped.";
});
window.addEventListener("pagehide", stopCamera, { once: true });

await setupNavigation();
try {
  const user = await currentUser();
  if (!user) {
    pageStatus.textContent = "Log in with a staff account to check in tickets.";
    pageStatus.append(" ", el("a", {
      href: "/login.html?next=%2Fcheckin.html",
      text: "Log in",
    }));
  } else if (user.role !== "staff") {
    pageStatus.textContent = "This page is available to staff accounts only.";
  } else {
    const { events } = await listEvents();
    eventSelect.append(...events.map((event) => el("option", {
      value: event.id,
      text: `${event.title} · ${event.city}`,
    })));
    const selectedEvent = new URLSearchParams(location.search).get("eventId");
    if (selectedEvent && events.some((event) => event.id === selectedEvent)) {
      eventSelect.value = selectedEvent;
    }
    panel.hidden = false;
    pageStatus.textContent = "Choose the event, then scan or paste a booking QR code.";
  }
} catch (error) {
  pageStatus.textContent = `Could not prepare check-in: ${error.message}`;
}
