# Build 9 security checklist

- Login tokens and ticket QR tokens use different random secrets. Both secrets must be at least 32 bytes, and the server refuses to start if the ticket secret is missing or matches the login secret.
- Ticket QR payloads contain only the booking reference and issue time. They contain no attendee name, email, or other personal data. The HMAC-SHA256 signature is compared in constant time.
- Only an authenticated staff account can check in a booking. The server checks that the booking is paid, belongs to the selected event, and has not already been checked in.
- The conditional database update changes a paid booking to checked in once. A repeated scan returns the first check-in time; refunded, cancelled, pending, forged, and wrong-event codes are rejected.
- Login attempts are limited to 10 per IP per 15 minutes. Check-in attempts are limited to 30 per IP per minute. The application uses the direct socket IP and does not trust a caller-supplied forwarding header.
- Every response includes a Content Security Policy that disallows inline scripts, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.
- GitHub Actions runs `npm test` on every push and pull request. Secrets belong in the local `.env` file or deployment secret storage, never in Git.

## Local secret setup

Create a separate random value for `TICKET_TOKEN_SECRET` and add it to your local `.env`. For example, run this command in PowerShell to generate a value:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Do not use the generated value in source code or commit it. The `.env.example` file contains names only.

## Scope note

The Build 9 prompt specifies one QR token per paid booking and signs only its booking reference and issue time. This implementation checks in the whole booking and its currently valid ticket holders together. Supporting separate admissions for tickets within a multi-ticket booking would require a ticket-specific claim in the signed token, which is not part of that payload specification.
