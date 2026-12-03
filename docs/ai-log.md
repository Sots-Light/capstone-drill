# AI Log

## Build 1

### Entry 1: (First Run)
- **I wanted the ticket Id to carry the name of theuser and then the code afterwards**
- **AI gave me the script - export function newReference(personName) {
  const cleanName = personName.trim().toUpperCase().replace(/[^A-Z]/g, "");
  return `${cleanName}-${randomChars(5)}`; **
- **what was wrong here is the security bridge in the fact that the story categorically says that the name must not appear with the QR scan, and since that will create a bridge my AI updated with a better script - export function newReference() {
  return `${randomChars(4)}-${randomChars(4)}`; **

## Build 2

### Entry 1: Build 2 implementation
- **What I asked:** Implement search, filtering, stable merge sort, publishing, unpublishing and automated tests using the teacher's Build 2 requirements.
- **What came back:** Added the Build 2 domain functions, `node:test` tests, runnable trial examples and the `npm test` command. Kept money in kobo and retained a separate ID for every booking and ticket.
- **What was wrong (or "nothing"):** The teacher's prompt says cents and names publishing but not unpublishing; these were adapted to kobo and the agreed S04 publish/unpublish criteria. An invalid calendar date was also being normalized by JavaScript, so real-date validation was tightened.
- **Agreed S04 criteria:** Publishing a tiered draft makes it public; publishing without tiers returns `INVALID_STATE` and keeps it hidden; unpublishing returns it to draft and removes it from the public list.

## Build 3

### Entry 1: Architecture, state machine and server skeleton
- **What I asked:** Follow the Build 3 baseline while keeping separate ticket IDs, including a ticket-level status so an individual returned ticket can be marked refunded without changing the other tickets.
- **What came back:** Added architecture and lifecycle diagrams, booking and ticket transition rules, an HTTP router/server, `/health`, safe static-file serving, `PORT` configuration, automated tests and learning trials.
- **What was wrong:** The first `npm test` run had one failure because the new cancellation test used `cancelBooking` without importing it. I explained the `ReferenceError`, and I added the missing import in the test file. The next `npm test` run passed. I also clarified the architecture documentation by adding an embedded HTTP request/data-flow diagram with component shapes and arrows.
- **Design decision:** The booking state tracks payment and overall cancellation/refund; each ticket state tracks an individual return or check-in. A partial ticket refund leaves the booking paid and the other tickets valid. Payment/refunds/scanning are not implemented in this build.
- **Manual check:** Started the local server and opened `/health`; it returned `{"status":"ok"}`.

## Build 4

### Entry 1: Working REST API in memory
- **What I asked:** Implement the Build 4 API using injected async services/repository, mock payment, API-level tests and curl examples, while preserving kobo and individual ticket IDs.
- **What came back:** Added event and booking services, a memory repository, API routes, mock payment gateway, application wiring, curl examples, and real-HTTP API tests. Publishing and unpublishing are both available; organizer and booking ownership use `x-user-id`.
- **What was wrong (or "nothing"):** The user ran `npm test`: all 53 tests passed (7 suites, 0 failures). Manual curl checks succeeded for event and tier creation, publishing and unpublishing, named-ticket booking, mock payment, filtered search, and cancelling an unpaid booking. Cancellation returned the booking and ticket as cancelled; unpublishing returned the event to draft.
- **Agreed choices:** Prices and booking totals remain whole kobo. Each booking ticket has its own ID and a first/last name. Tests configure the payment mock to decline; the caller sends no card data or decline flag. Only the booking owner can pay, and only the event organizer can manage the event.

### Entry 2: Simulated partial ticket refund
- **What I asked:** Add and test a partial refund so that refunding one ticket from a three-ticket booking returns only that ticket's price, restores one seat, and keeps the other tickets valid.
- **What came back:** Added an owner-only API operation to refund a ticket from a paid booking. The mock gateway records a simulated refund for that ticket's kobo price; the ticket is marked refunded, `refundedAmountInKobo` is tracked, and one seat is released. The booking stays paid while any ticket remains valid and becomes refunded only after all its tickets are refunded.
- **What was wrong (or "nothing"):** The full `npm test` run passed: all 55 tests across 7 suites, with 0 failures. The user manually created and paid a three-ticket booking, refunded one ticket through the API, and checked event search. The response showed `refundedAmountInKobo: 500000`, the booking still `paid`, only the selected ticket `refunded`, the other two tickets `valid`, and `seatsLeft: 1`. The refund is simulated only; it does not transfer money to a real bank or card account.
- **Agreed choices:** Refund one ticket by its ticket ID. Keep the other tickets valid, add one seat back to availability, and do not claim a real payment was sent.

## Build 5

### Entry 1: SQLite persistence and last-seat concurrency
- **What I asked:** Move the Build 4 API from memory to SQLite, preserve individual ticket records and refund status, reproduce the last-ticket race, and fix it with an atomic database reservation.
- **What came back:** Added a constrained SQLite schema and repository, wired the running server to persistent SQLite while keeping memory injection available to existing API tests, added an idempotent seed script, and added a 50-request oversell demo and regression test. The atomic repository operation reserves capacity and saves the booking and its tickets in one transaction. Refund and cancellation seat releases now update the database directly. Ticket IDs, ticket states, booking payment state, and refund totals are persisted.
- **What was wrong (or "nothing"):** The user reran the full test suite on 2026-11-26: 58 tests, 0 failures. They also reran `npm run oversell`, confirming the expected results: before the fix, 50 bookings succeeded while sold was recorded as 1 for capacity 1; after the fix, exactly 1 booking succeeded and 49 received `SOLD_OUT`, with sold=1/1. In the initial verification, `npm run seed` seeded once and skipped on the second run, and the user confirmed the seeded event remained available after a server restart.
- **Agreed choices:** Keep money in whole kobo. Persist each ticket as its own row, including its ID, attendee names, status, and refund timestamp, so partial refunds survive restarts.

## Build 6

### Entry 1: Browser frontend on mock data
- **What I asked:** Build the browser event-browsing and checkout experience from the Build 6 guide, keeping the project's whole-kobo prices and collecting first/last name for each ticket holder.
- **What came back:** Added home and event pages, accessible DOM helpers, mock events and a mock API, search/filter/sort UI, named ticket booking, sold-out handling, a checkout countdown, and approved/declined mock payment choices. Booking confirmation shows each ticket ID with its attendee name.
- **What was wrong (or "nothing"):** JavaScript syntax checks passed and `npm test` passed all 63 tests (10 suites, 0 failures). Browser verification showed the event list, filters, and sold-out states; a two-ticket booking displayed both attendee names and the ₦10,000 total, allowed retry after a declined mock payment, and then showed two distinct ticket IDs with their holders after approval. The frontend mock API is deliberately separate from SQLite and does not send network requests; connecting the real API is planned for Build 7.
- **Agreed choices:** Collect first and last name for every ticket during booking; show the names with their ticket IDs on the mock confirmation. Prices remain whole kobo internally and are displayed in naira. No real card information is collected.

## Build 7

### Entry 1: Authentication, access control, and connected pages
- **What I asked:** Follow the teacher's Build 7 requirements, connect the browser pages to the SQLite API, and agree on the access rules before implementation.
- **What came back:** Added password hashing, signed expiring bearer tokens, attendee sign-up/login, organizer applications and admin approval, admin-created staff, role and event-ownership checks, private booking endpoints, and real API-backed Login, My Tickets, and Organizer pages. Added a compatibility migration for existing user tables and setup/API documentation.
- **Agreed choices:** Only admins create staff; organizers need admin approval before managing events; attendees can book; an attendee asking for someone else's booking receives `NOT_FOUND`; and browser login uses tab-scoped `sessionStorage` (refresh survives, closing the tab ends the session). Admin is a privileged staff account, not a public sign-up role. Payment is still simulated, with no real card details.
- **What was wrong (or "nothing"):** The full `npm test` run passed all 67 tests across 11 suites (0 failures). JavaScript syntax checks passed for 48 files, `git diff --check` found no whitespace errors, and the workspace Problems check reported no errors. An isolated browser smoke test covered organizer application and approval, event creation/publication, attendee booking, a declined payment followed by an approved retry, and the My Tickets view with separate ticket IDs.
- **Learning note:** Role checks belong on the API, not only in the browser. The server verifies the token and checks the user's current role/status and resource ownership before each protected operation; hiding a page or button is not a security boundary.

### Entry 2: Admin dashboard for organizer approval
- **What I asked:** Add an admin page so the organizer-approval step can be demonstrated in the website rather than through a terminal command.
- **What came back:** Added an admin-only dashboard that lists pending organizer applications with Approve and Reject actions. Admin accounts see an Admin navigation link and are sent to the dashboard after login. Every list/action still uses the existing API routes, which independently require admin access.
- **What was wrong (or "nothing"):** All 68 tests passed across 11 suites (0 failures), syntax checks passed for 49 JavaScript files, `git diff --check` found no whitespace errors, and the Problems check reported no errors. In a browser against a temporary in-memory server, an admin signed in, saw one pending application, approved it, and saw the empty-queue message. The temporary server was stopped afterward.
- **Learning note:** Hiding a link or showing an access-denied message improves the interface, but the API must enforce authorization too. The admin endpoint does that, so a non-admin cannot fetch the application list or approve/reject an organizer by visiting a URL directly.

### Entry 3: End-to-end website test
- **What I asked:** Continue testing Build 7 in the website without using the saved SQLite database.
- **What came back:** Using a temporary in-memory server, an approved organizer signed in, created a draft event, added a General tier, and published it. An attendee signed up, opened the published event, booked a named ticket, completed the approved mock payment, and saw the paid booking and ticket ID on My Tickets.
- **What was wrong (or "nothing"):** The complete browser flow succeeded. The test server was stopped after the test. It used in-memory data only; no saved SQLite data or real payment was involved.
- **Learning note:** Publishing made the event visible to the attendee's public event list. The attendee's booking and payment were associated with their signed-in account, and the same booking appeared on My Tickets after payment.

### Entry 4: Resetting an existing admin password
- **What I asked:** The only admin email was already registered, but the password entered on the website did not work.
- **What came back:** Added `npm run admin:reset-password`, a local setup command that finds an existing admin by email and replaces only its scrypt password hash with the password in `.env`. It refuses to modify ordinary staff, attendee, or unknown accounts, and it does not create duplicate admins or touch events/bookings.
- **What was wrong (or "nothing"):** Automated tests cover successful password reset, rejection of non-admin and missing accounts, password validation, and sign-in using the new password. The command should be run with the server stopped; after it succeeds, restart the server and log in with the same admin email and replacement password.
- **Learning note:** Creating an account and resetting its password are different operations. `admin:create` only creates a new account; the reset command deliberately updates the credential for the existing admin while retaining its account identity and privileges.

## Build 8

### Entry 1: Booking expiry, cancellation refunds, and waitlists
- **What I asked:** Implement Build 8 after agreeing the refund thresholds, currency, unpaid hold duration, and waitlist-offer workflow.
- **What came back:** Added an injected clock, 15-minute pending-booking holds, cancellation refund quotes and simulated refunds, 10-minute single-ticket waitlist offers, offer acceptance into pending bookings, and cleanup at startup and every 30 seconds. Seats are transferred to the next waiter rather than temporarily appearing available. The website now shows cancellation previews, countdowns, pay/cancel controls, waitlist join forms, and offer acceptance.
- **Agreed choices:** Use 100% refunds at least 7 days before event start, 50% from 2 days up to under 7 days, and 0% under 2 days. Exact boundaries use the better tier. Reject cancellation once the event has started. Keep amounts in whole kobo and round a 50% refund down. Pending bookings hold seats for 15 minutes; offers last 10 minutes. A waitlist entry is for one named ticket, and accepting creates a pending booking for the held seat.
- **What was wrong (or "nothing"):** The first full run exposed an existing test expectation that paid bookings could not be cancelled; the test was updated to check the new policy. A later SQLite integration test caught and fixed an acceptance-order issue caused by a foreign key on the offer's booking reference. The final `npm test` run passed all 78 tests across 12 suites, with 0 failures. The lifecycle tests cover refund boundaries, expiry, waitlist transfer, concurrent payment/cancellation claims, SQLite migration/persistence, and API/client routes.
- **Learning note:** A timeout callback alone is not enough to enforce expiry. The payment and offer-acceptance requests check timestamps themselves; the maintenance job cleans up expired records and transfers seats. Database compare-and-set claims and transactions prevent two concurrent requests from charging, refunding, or releasing the same seat twice.
- **Documentation note:** The teacher guide references a separate debugging exercise file, but that file was not present in the teacher repository during implementation.
- **Browser smoke test:** Added `npm run build8:demo`, which starts a localhost-only server on port 3010 using a random signing key and a SQLite database in the OS temporary directory; it does not read `.env` or use the normal app database. Verified admin login, organizer signup/approval, event and tier creation/publication, attendee booking and its countdown, sold-out waitlist join, pending-booking cancellation with seat offer, offer acceptance and new hold, payment, and a 100% cancellation refund. The demo server is available for the user to inspect and removes its temporary database when stopped with Ctrl+C.

## Build 9

### Entry 1: Signed booking QR codes and staff check-in
- **What I asked:** Implement the locally supplied Build 9 QR/check-in, security, and CI work, without repeating the teacher's newer account/role work that this project already has.
- **What came back:** Added HMAC-SHA256 ticket tokens with constant-time signature comparison, QR display on paid bookings, staff check-in by paste/scanner/camera, wrong-event and used-booking rejection, an atomic SQLite check-in update, login/check-in rate limits, response security headers, a separate `TICKET_TOKEN_SECRET`, tests, GitHub Actions CI, and security/build documentation.
- **What was wrong or ambiguous:** The written prompt says one QR per booking and restricts its signed payload to the booking reference and issue time, while the story wording says “ticket QR.” This implementation follows the exact payload and checks in all ticket holders for that booking together. If attendees need to enter separately, the teacher must approve a ticket-specific token claim before that flow can be implemented.
- **Learning note:** A signed QR code proves the booking reference was issued by the server; it does not prove that the booking is still eligible. The database update also checks payment status, event, and prior use. Keeping the validation and status change in one conditional update prevents two simultaneous staff scans from both succeeding.
- **Verification:** `npm test` passed all tests, including signature tampering, private-payload shape, unauthorized role, cancelled/refunded and wrong-event bookings, duplicate and concurrent scans, both rate limits, HTTP security headers, and QR image generation.
