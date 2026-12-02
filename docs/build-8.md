# Build 8: Booking lifecycle, refunds, and waitlists

Build 8 adds timed pending bookings, cancellation refunds, and a per-ticket-tier waitlist to the authenticated SQLite-backed event app.

## Agreed project choices

- Cancellation refund policy uses the chosen 7-day / 2-day schedule: 100% at least 7 days before the event; 50% from 2 days up to under 7 days; and 0% under 2 days. At exact boundaries, the better tier applies. A cancellation at or after event start returns `EVENT_STARTED`.
- Prices, booking totals, and refunds remain whole kobo. A percentage refund is rounded down to a whole kobo.
- Unpaid bookings hold seats for 15 minutes. A payment request that arrives after its expiry is rejected, even if the maintenance job has not run yet.
- A waitlist entry represents one ticket and records the holder's first and last name. Offers last 10 minutes.
- Accepting an offer creates a pending booking for the already-held seat. Payment is then due within the normal 15-minute window through My Tickets.
- Expired offers pass their held seat to the next waiter. If there is no waiter, the seat is made available.
- The instructor guide mentions a separate debugging exercise, but that exercise document was not present in the teacher repository during implementation.

## Main flow

1. An attendee creates a booking. The response includes `expiresAt`; its seat is reserved immediately.
2. The attendee pays or cancels within 15 minutes. The My Tickets page shows the remaining time. An expired booking can no longer be paid.
3. Before cancelling, the attendee can request a refund quote. The server calculates the quote from the event start time and current time. Paid cancellations use the quote; unpaid cancellation returns no refund because no payment was taken.
4. If a sold-out tier gains a seat through ticket refund, booking cancellation, or hold expiry, that seat is offered to the earliest active waiter without being exposed as generally available.
5. The attendee accepts the offer within 10 minutes. A pending booking appears in My Tickets and the attendee has 15 minutes to pay.

## API additions

- `GET /api/bookings/{reference}/cancellation-quote`
- `POST /api/waitlist`
- `GET /api/waitlist/offers`
- `POST /api/waitlist/{entryId}/accept`

Existing booking routes now enforce payment expiry, support cancellation refunds, and transfer freed seats to waiters. All endpoints require the attendee's signed bearer token.

## Reliability details

- Repository compare-and-set claims prevent concurrent payment and cancellation from processing the same booking twice. Ticket refunds also claim the ticket before calling the mock gateway.
- Seat transfer and status changes occur in SQLite transactions. A seat remains counted as sold while it is offered, accepted, or attached to the resulting pending booking.
- The server runs cleanup at startup and every 30 seconds. It expires pending bookings and waitlist offers and moves any held seats onward. The scheduler is cleared when the server closes.
- The cleanup scheduler is a recovery mechanism, not the expiry authority: payment and offer acceptance check the exact expiry timestamp at request time.
- Payments and refunds remain simulated. No real card details or money are handled.

## Manual browser check

For an isolated website check that does not read `.env` or use `data/capstone.sqlite`, run `npm run build8:demo` in a terminal. It creates a temporary SQLite database under your operating system's temporary folder, prints a temporary admin login, and serves the site at `http://127.0.0.1:3010`. The demo database is deleted when you press Ctrl+C; its random token-signing key is discarded. If port 3010 is occupied, set `BUILD8_DEMO_PORT` to another available port before starting it.

1. Sign in with the printed demo admin credentials, or create and approve an organizer through the temporary admin account.
2. Publish an event dated at least 7 days in the future, then create two attendee accounts.
3. Book and pay for the last ticket. On another attendee account, open the event and join the sold-out tier's waitlist.
4. Refund the paid ticket (or cancel its paid booking). Confirm the seat remains sold while the offer is open.
5. Sign in as the waiter, accept the offer from My Tickets, and confirm the named pending ticket appears with a 15-minute payment countdown.
6. Check the cancellation quote at the 7-day and 2-day boundaries using events scheduled relative to the test clock.

The automated suite covers the refund boundaries, seat transfer, hold and offer expiry, SQLite persistence, and concurrent payment/cancellation claims.
