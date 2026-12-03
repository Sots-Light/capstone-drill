# Build 7-8 API examples

These examples use signed bearer tokens. The old `x-user-id` header examples from Builds 4-6 are no longer valid for protected routes.

## 1. Prepare local environment and create the first admin

Copy `.env.example` to `.env` and set separate private random values of at least 32 bytes for `TOKEN_SECRET` and `TICKET_TOKEN_SECRET`, plus the first admin email and password:

```bash
cp .env.example .env
```

`.env` is ignored by Git. Never commit it or share the values. The `admin:create` script stores only a scrypt password hash in SQLite. Run it once:

```bash
npm run admin:create
npm start
```

If the admin account already exists and you need to replace its password, set the same admin email and the new password in `.env`, then run `npm run admin:reset-password` instead of `admin:create`. Restart the server afterward. This command updates only an existing admin's password hash and does not change event or booking data.

Keep the server running. In another Git Bash terminal, use `curl` for the following requests. Replace the sample emails and passwords with your own.

## 2. Sign up as an organizer

Public sign-up can create attendee or organizer accounts. New organizer accounts are pending until an admin approves them. Staff accounts cannot be created through public sign-up.

```bash
curl -s -X POST http://localhost:3000/api/auth/signup \
  -H "Content-Type: application/json" \
  -d '{"email":"organizer@example.com","password":"replace-this-password","role":"organizer"}'
```

Copy the returned `user.id` for the approval request. The returned token can be used to view `/api/auth/me`, but pending organizers cannot create events yet.

## 3. Sign in as the admin and approve the organizer

```bash
curl -s -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@example.com","password":"your-admin-password"}'
```

Copy the returned token. In Git Bash, set it for the next command:

```bash
ADMIN_TOKEN="paste-admin-token-here"
ORGANIZER_ID="paste-organizer-user-id-here"
```

List pending applications and approve one:

```bash
curl -s http://localhost:3000/api/admin/organizers \
  -H "Authorization: Bearer ${ADMIN_TOKEN}"

curl -i -X POST "http://localhost:3000/api/admin/organizers/${ORGANIZER_ID}/approve" \
  -H "Authorization: Bearer ${ADMIN_TOKEN}"
```

The admin can reject an application with `POST /api/admin/organizers/{id}/reject`. The admin can also create a staff account with `POST /api/admin/staff`, using a JSON body containing an email and password.

## 4. Sign in as the approved organizer and publish an event

```bash
curl -s -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"organizer@example.com","password":"replace-this-password"}'
```

Copy the returned token and use it for organizer actions:

```bash
ORGANIZER_TOKEN="paste-organizer-token-here"

curl -i -X POST http://localhost:3000/api/events \
  -H "Authorization: Bearer ${ORGANIZER_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"title":"Lagos Tech Meetup","city":"Lagos","venue":"City Hall","startsAt":"2027-12-05T17:00:00+01:00"}'
```

Use the event ID from the response to create a tier, then publish it:

```bash
EVENT_ID="paste-event-id-here"

curl -i -X POST "http://localhost:3000/api/events/${EVENT_ID}/tiers" \
  -H "Authorization: Bearer ${ORGANIZER_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"name":"General","priceInKobo":500000,"capacity":3}'

curl -i -X POST "http://localhost:3000/api/events/${EVENT_ID}/publish" \
  -H "Authorization: Bearer ${ORGANIZER_TOKEN}"
```

Organizers can list their own events at `GET /api/organizer/events`. Only the event owner can manage an event.

## 5. Sign up as an attendee, book, and pay

```bash
curl -s -X POST http://localhost:3000/api/auth/signup \
  -H "Content-Type: application/json" \
  -d '{"email":"attendee@example.com","password":"replace-this-password","role":"attendee"}'
```

Use that token to book tickets. Each ticket needs its own first and last name:

```bash
ATTENDEE_TOKEN="paste-attendee-token-here"
TIER_ID="paste-tier-id-here"

curl -i -X POST http://localhost:3000/api/bookings \
  -H "Authorization: Bearer ${ATTENDEE_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{\"tierId\":\"${TIER_ID}\",\"tickets\":[{\"firstName\":\"Ada\",\"lastName\":\"Obi\"}]}"
```

Copy the booking reference. The mock result token can be `mock-card-approved` or `mock-card-declined`; neither is a real card number:

```bash
BOOKING_REFERENCE="paste-booking-reference-here"

curl -i -X POST "http://localhost:3000/api/bookings/${BOOKING_REFERENCE}/pay" \
  -H "Authorization: Bearer ${ATTENDEE_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"paymentToken":"mock-card-approved"}'
```

`GET /api/bookings` lists only the signed-in attendee's own bookings. Asking for another attendee's booking returns `NOT_FOUND`. Access tokens expire after one hour; the website keeps a token in the current browser tab's session storage and removes it when that tab closes.

## 6. Build 8 cancellation and waitlist flows

New pending bookings include an `expiresAt` timestamp and hold the seats for 15 minutes. My Tickets lets the attendee pay or cancel while the hold is active. Before cancelling, request the quote:

```bash
curl -s "http://localhost:3000/api/bookings/${BOOKING_REFERENCE}/cancellation-quote" \
  -H "Authorization: ******"
```

The quote uses the agreed 7-day / 2-day policy and returns a whole-kobo refund amount and percentage. A paid booking can then be cancelled:

```bash
curl -i -X POST "http://localhost:3000/api/bookings/${BOOKING_REFERENCE}/cancel" \
  -H "Authorization: ******"
```

When a tier is sold out, join its waitlist with the attendee's ticket-holder name:

```bash
curl -i -X POST http://localhost:3000/api/waitlist \
  -H "Authorization: ******" \
  -H "Content-Type: application/json" \
  -d "{\"tierId\":\"${TIER_ID}\",\"firstName\":\"Ada\",\"lastName\":\"Obi\"}"
```

Check active offers and accept one within 10 minutes:

```bash
curl -s http://localhost:3000/api/waitlist/offers \
  -H "Authorization: ******"

WAITLIST_ENTRY_ID="paste-entry-id-here"
curl -i -X POST "http://localhost:3000/api/waitlist/${WAITLIST_ENTRY_ID}/accept" \
  -H "Authorization: ******"
```

Acceptance creates a pending booking for the held seat; pay for it from My Tickets within 15 minutes. Maintenance expires unpaid holds and offers every 30 seconds and runs once when the server starts.
