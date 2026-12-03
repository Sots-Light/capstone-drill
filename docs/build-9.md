# Build 9: QR check-in, security, and CI

Build 9 implements the locally provided QR/check-in requirements (S14–S16), on top of the existing Build 7 authentication and Build 8 booking lifecycle.

## What this build delivers

- My Tickets displays a QR code for paid bookings. The signed payload contains only the booking reference and issue time; names and email addresses are not encoded.
- Staff can choose a published event and check in a code by pasting it, using a keyboard QR scanner, or using the browser camera when native QR detection is available.
- The server rejects invalid signatures, non-paid or refunded/cancelled bookings, wrong-event scans, and repeated scans. A duplicate response includes the first check-in time.
- The check-in claim is one conditional database `UPDATE`, so concurrent scans cannot both be admitted.
- Security headers and per-IP login/check-in attempt limits are applied by the HTTP server.
- GitHub Actions runs `npm test` on every push and pull request.

The browser QR encoder is vendored at `public/js/qr.js` and used as a black box. Its MIT license is included in `public/js/qr.LICENSE`.

## Secrets

The server requires both `TOKEN_SECRET` and `TICKET_TOKEN_SECRET`. Each must be a random value of at least 32 bytes, and they must not be equal. Add a new `TICKET_TOKEN_SECRET` to your local `.env`; do not share or commit either secret. See [the security checklist](./security-checklist.md).

## Manual browser check

For a safe local browser check without changing `.env` or using the normal database, run `npm run build8:demo` in a terminal. It generates temporary signing secrets and a temporary SQLite database, then serves the current app at `http://127.0.0.1:3010`. Keep that terminal open while testing; press Ctrl+C in that same terminal when finished to stop the server and delete its temporary data. You can also use your regular server after setting both secrets in `.env`.

1. Sign in as an attendee, book and pay for a ticket, and open My Tickets. Confirm a QR code appears only after payment.
2. Log in to the isolated demo as its printed admin credentials. Create a staff user through the existing admin API:

   ```powershell
   $login = Invoke-RestMethod -Uri "http://127.0.0.1:3010/api/auth/login" -Method Post -ContentType "application/json" -Body (@{ email = "admin@build8-demo.test"; password = "<paste the printed password>" } | ConvertTo-Json)
   Invoke-RestMethod -Uri "http://127.0.0.1:3010/api/admin/staff" -Method Post -Headers @{ Authorization = "Bearer $($login.token)" } -ContentType "application/json" -Body (@{ email = "staff@example.test"; password = "choose-a-password" } | ConvertTo-Json)
   ```

3. Log in as the new staff user and open `/checkin.html`.
4. Choose the event and scan the attendee’s QR code or paste its code. Confirm the page reports the booking and check-in time.
5. Submit the same code again. Confirm the request is rejected and shows the original check-in time.
6. Try an attendee account, a code with one character changed, a code from another event, and a cancelled or refunded booking. Each must be rejected.
7. Open the repository’s Actions tab after pushing a change and confirm the CI test job passes.

## Story scope

- **S14:** Staff can check in a paid booking for the selected event, and the time is recorded.
- **S15:** Forged, repeated, wrong-event, cancelled, and refunded scans are rejected; an attendee cannot use the staff endpoint; concurrent scans admit only one request.
- **S16:** `npm test` runs automatically on each push and pull request.

The teacher prompt defines a QR for a booking and a signed payload containing only the booking reference and issue time. This build therefore treats a multi-ticket booking as one admission group; ticket-by-ticket admissions would require an updated token specification.
