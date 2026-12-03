CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'attendee' CHECK (role IN ('attendee', 'organizer', 'staff')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'rejected')),
  is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  organizer_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  city TEXT NOT NULL CHECK (length(trim(city)) > 0),
  venue TEXT NOT NULL DEFAULT '',
  starts_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'published'))
);

CREATE TABLE IF NOT EXISTS ticket_tiers (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  price_in_kobo INTEGER NOT NULL CHECK (price_in_kobo > 0),
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  sold INTEGER NOT NULL DEFAULT 0 CHECK (sold >= 0 AND sold <= capacity)
);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  booked_by TEXT NOT NULL REFERENCES users(id),
  tier_id TEXT NOT NULL REFERENCES ticket_tiers(id),
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'cancelled', 'refunded', 'checked_in')),
  created_at TEXT NOT NULL,
  expires_at TEXT,
  payment_claim TEXT,
  cancellation_claim TEXT,
  paid_at TEXT,
  checked_in_at TEXT,
  amount_in_kobo INTEGER NOT NULL CHECK (amount_in_kobo > 0),
  refunded_amount_in_kobo INTEGER NOT NULL DEFAULT 0
    CHECK (refunded_amount_in_kobo >= 0 AND refunded_amount_in_kobo <= amount_in_kobo)
);

CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL CHECK (length(trim(first_name)) > 0),
  last_name TEXT NOT NULL CHECK (length(trim(last_name)) > 0),
  holder_name TEXT NOT NULL CHECK (length(trim(holder_name)) > 0),
  price_in_kobo INTEGER NOT NULL CHECK (price_in_kobo > 0),
  status TEXT NOT NULL CHECK (status IN ('valid', 'refunded', 'cancelled', 'checked_in')),
  issued_at TEXT NOT NULL,
  used_at TEXT,
  refunded_at TEXT,
  refund_claim TEXT
);

CREATE INDEX IF NOT EXISTS ticket_tiers_event_id_idx ON ticket_tiers(event_id);
CREATE INDEX IF NOT EXISTS bookings_tier_id_idx ON bookings(tier_id);
CREATE INDEX IF NOT EXISTS tickets_booking_id_idx ON tickets(booking_id);

CREATE TABLE IF NOT EXISTS waitlist_entries (
  id TEXT PRIMARY KEY,
  tier_id TEXT NOT NULL REFERENCES ticket_tiers(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  first_name TEXT NOT NULL CHECK (length(trim(first_name)) > 0),
  last_name TEXT NOT NULL CHECK (length(trim(last_name)) > 0),
  status TEXT NOT NULL CHECK (status IN ('waiting', 'offered', 'accepted', 'expired')),
  created_at TEXT NOT NULL,
  offer_expires_at TEXT,
  booking_reference TEXT REFERENCES bookings(reference)
);

CREATE INDEX IF NOT EXISTS waitlist_tier_status_created_idx
  ON waitlist_entries(tier_id, status, created_at, id);
CREATE INDEX IF NOT EXISTS waitlist_user_status_idx
  ON waitlist_entries(user_id, status);
CREATE INDEX IF NOT EXISTS waitlist_offer_expiry_idx
  ON waitlist_entries(status, offer_expires_at) WHERE status = 'offered';
CREATE UNIQUE INDEX IF NOT EXISTS waitlist_active_user_tier_unique_idx
  ON waitlist_entries(tier_id, user_id) WHERE status IN ('waiting', 'offered');
