# Build 7: Authentication and connected website

Build 7 connects the Build 6 pages to the SQLite-backed API and adds sign-in, role checks, private bookings, an attendee ticket list, an organizer dashboard, and an admin dashboard.

## Agreed project choices

- Passwords are stored as scrypt hashes with a unique random salt; API responses never contain passwords or password hashes.
- Signed HS256 tokens expire after one hour. The frontend stores the token in `sessionStorage`, so refreshes keep the session but closing the tab ends it.
- Public sign-up permits attendee accounts and organizer applications. Organizer accounts start as `pending` and cannot manage events until an admin approves them.
- Public sign-up cannot create staff accounts. The first admin account is created through `npm run admin:create`; an admin can approve/reject organizers and create staff through admin-only API routes. Admin accounts use the `staff` role plus a separate admin privilege flag.
- An attendee requesting another attendee's booking receives `NOT_FOUND`. Organizers can manage only their own events. The server enforces all role and ownership checks.
- Payment remains simulated. `mock-card-approved` and `mock-card-declined` are test outcomes, not payment-card details.
- Existing ticket attendee names and ticket IDs remain separate. Money is stored in whole kobo.

## Local setup

1. Copy `.env.example` to `.env`.
2. Generate a private random secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and paste the output as `TOKEN_SECRET` in `.env`.
3. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` to the first admin account's credentials.
4. Run `npm run admin:create` once, then `npm start`.

`.env` and SQLite data are ignored by Git. Do not commit credentials. Back up `data/capstone.sqlite` before the first Build 7 server run. The database connection adds missing user columns without deleting prior events, bookings, or tickets. Earlier placeholder user IDs have no email or password, so they are not sign-in accounts; existing events remain in the database but are not manageable by a new organizer until created under an approved account.

If the admin account already exists but its password is unknown, set its existing email in `ADMIN_EMAIL` and the replacement password in `ADMIN_PASSWORD`, then run `npm run admin:reset-password`. This updates only the password hash for an existing admin account; it does not create another account or modify events, bookings, or tickets. Restart the server after resetting the password, then sign in with the same email and the new password.

## Main browser flow

1. Create an organizer account from the sign-up page. It will show as awaiting approval.
2. Sign in as admin, open the Admin link in the account navigation, and approve or reject the application from the dashboard. The page lists pending applications and is available only to the admin account. The server enforces admin access on every request.
3. Sign in as that organizer, create an event draft, add a ticket tier, and publish it from the organizer dashboard.
4. Sign up or sign in as an attendee, open the event, add a name for each ticket, and complete the mock payment flow.
5. Visit My Tickets; the server returns only the signed-in attendee's bookings and ticket holders.

Booking expiration is not part of this build; the countdown/hold behavior belongs to a later build. Build 7's mock payment may be approved or declined, and no real payment is processed.

## Completion checks

- Sign-up/login responses never expose passwords or hashes; duplicate emails return `EMAIL_TAKEN`.
- Unknown email and wrong password return the same `INVALID_CREDENTIALS` response.
- Missing, edited, wrong-algorithm, and expired tokens are rejected.
- Pending organizers cannot manage events. Admin approval activates their organizer role.
- Only an admin can view and approve/reject pending organizer applications from the admin dashboard.
- Attendee cannot create/manage events; staff cannot create events or attendee bookings.
- Attendees can list and read only their own bookings; requesting another attendee's booking returns `NOT_FOUND`.
- `npm test` covers login, bad/expired tokens, role checks, organizer ownership, and booking privacy.
