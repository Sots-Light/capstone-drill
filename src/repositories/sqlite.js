import { DomainError } from "../domain/errors.js";
import { openDatabase } from "../db/connection.js";

function eventFromRow(row, tierIds = []) {
  return {
    id: row.id,
    organizerId: row.organizer_id,
    title: row.title,
    city: row.city,
    venue: row.venue,
    startsAt: row.starts_at,
    status: row.status,
    tierIds,
  };
}

function tierFromRow(row) {
  return {
    id: row.id,
    eventId: row.event_id,
    name: row.name,
    priceInKobo: Number(row.price_in_kobo),
    capacity: Number(row.capacity),
    sold: Number(row.sold),
  };
}

function ticketFromRow(row) {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    holderName: row.holder_name,
    priceInKobo: Number(row.price_in_kobo),
    status: row.status,
    issuedAt: row.issued_at,
    usedAt: row.used_at,
    ...(row.refunded_at === null ? {} : { refundedAt: row.refunded_at }),
  };
}

function waitlistEntryFromRow(row) {
  if (!row) return undefined;
  return {
    id: row.id,
    tierId: row.tier_id,
    userId: row.user_id,
    firstName: row.first_name,
    lastName: row.last_name,
    status: row.status,
    createdAt: row.created_at,
    ...(row.offer_expires_at === null ? {} : { offerExpiresAt: row.offer_expires_at }),
    ...(row.booking_reference === null ? {} : { bookingReference: row.booking_reference }),
  };
}

function insertUser(database, userId) {
  database.prepare(
    "INSERT OR IGNORE INTO users (id, created_at) VALUES (?, ?)",
  ).run(userId, new Date().toISOString());
}

function userFromRow(row) {
  if (!row) return undefined;
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    role: row.role,
    status: row.status,
    isAdmin: row.is_admin === 1,
    createdAt: row.created_at,
  };
}

function insertBooking(database, booking) {
  database.prepare(`
    INSERT INTO bookings (
      id, reference, booked_by, tier_id, status, created_at, expires_at, paid_at,
      checked_in_at, amount_in_kobo, refunded_amount_in_kobo
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      reference = excluded.reference,
      booked_by = excluded.booked_by,
      tier_id = excluded.tier_id,
      status = excluded.status,
      created_at = excluded.created_at,
      expires_at = excluded.expires_at,
      paid_at = excluded.paid_at,
      checked_in_at = excluded.checked_in_at,
      amount_in_kobo = excluded.amount_in_kobo,
      refunded_amount_in_kobo = excluded.refunded_amount_in_kobo
  `).run(
    booking.id,
    booking.reference,
    booking.bookedBy,
    booking.tierId,
    booking.status,
    booking.createdAt,
    booking.expiresAt ?? null,
    booking.paidAt ?? null,
    booking.checkedInAt ?? null,
    booking.amountInKobo,
    booking.refundedAmountInKobo ?? 0,
  );

  database.prepare("DELETE FROM tickets WHERE booking_id = ?").run(booking.id);
  const insertTicket = database.prepare(`
    INSERT INTO tickets (
      id, booking_id, first_name, last_name, holder_name, price_in_kobo,
      status, issued_at, used_at, refunded_at, refund_claim
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const ticket of booking.tickets) {
    insertTicket.run(
      ticket.id,
      booking.id,
      ticket.firstName,
      ticket.lastName,
      ticket.holderName,
      ticket.priceInKobo,
      ticket.status,
      ticket.issuedAt,
      ticket.usedAt ?? null,
      ticket.refundedAt ?? null,
      ticket.refundClaim ?? null,
    );
  }
}

function inTransaction(database, operation) {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

function allocateFreedSeats(database, tierId, quantity, now, offerExpiresAt) {
  const offers = [];
  for (let index = 0; index < quantity; index += 1) {
    const waiting = database.prepare(`
      SELECT * FROM waitlist_entries
      WHERE tier_id = ? AND status = 'waiting'
      ORDER BY created_at, rowid
      LIMIT 1
    `).get(tierId);
    if (waiting) {
      const offered = database.prepare(`
        UPDATE waitlist_entries
        SET status = 'offered', offer_expires_at = ?
        WHERE id = ? AND status = 'waiting'
      `).run(offerExpiresAt, waiting.id);
      if (Number(offered.changes) === 1) {
        offers.push(waitlistEntryFromRow(
          database.prepare("SELECT * FROM waitlist_entries WHERE id = ?").get(waiting.id),
        ));
        continue;
      }
    }

    const released = database.prepare(`
      UPDATE ticket_tiers SET sold = sold - 1
      WHERE id = ? AND sold > 0
    `).run(tierId);
    if (Number(released.changes) !== 1) {
      throw new DomainError("INVALID_STATE", "Cannot release more seats than are currently sold");
    }
  }
  return offers;
}

export function createSqliteRepository({ filename } = {}) {
  const database = openDatabase(filename);

  function getTier(tierId) {
    const row = database.prepare("SELECT * FROM ticket_tiers WHERE id = ?").get(tierId);
    return row ? tierFromRow(row) : undefined;
  }

  function getBookingByReference(reference) {
    const row = database.prepare(
      "SELECT * FROM bookings WHERE reference = ?",
    ).get(reference);
    if (!row) return undefined;
    const tickets = database.prepare(
      "SELECT * FROM tickets WHERE booking_id = ?",
    ).all(row.id).map(ticketFromRow);
    return {
      id: row.id,
      reference: row.reference,
      bookedBy: row.booked_by,
      tierId: row.tier_id,
      status: row.status,
      createdAt: row.created_at,
      ...(row.expires_at === null ? {} : { expiresAt: row.expires_at }),
      ...(row.paid_at === null ? {} : { paidAt: row.paid_at }),
      ...(row.checked_in_at === null ? {} : { checkedInAt: row.checked_in_at }),
      amountInKobo: Number(row.amount_in_kobo),
      refundedAmountInKobo: Number(row.refunded_amount_in_kobo),
      tickets,
    };
  }

  function listTiersForEvent(eventId) {
    return database.prepare(
      "SELECT * FROM ticket_tiers WHERE event_id = ?",
    ).all(eventId).map(tierFromRow);
  }

  function saveBooking(booking) {
    return inTransaction(database, () => {
      insertUser(database, booking.bookedBy);
      insertBooking(database, booking);
      return booking;
    });
  }

  return {
    async createUser(user) {
      const result = database.prepare(`
        INSERT INTO users (id, email, password_hash, role, status, is_admin, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT DO NOTHING
      `).run(
        user.id,
        user.email,
        user.passwordHash,
        user.role,
        user.status,
        user.isAdmin ? 1 : 0,
        user.createdAt,
      );
      if (Number(result.changes) !== 1) {
        throw new DomainError("EMAIL_TAKEN", "An account with this email already exists");
      }
      return user;
    },

    async saveUser(user) {
      database.prepare(`
        INSERT INTO users (id, email, password_hash, role, status, is_admin, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          email = excluded.email,
          password_hash = excluded.password_hash,
          role = excluded.role,
          status = excluded.status,
          is_admin = excluded.is_admin
      `).run(
        user.id,
        user.email,
        user.passwordHash,
        user.role,
        user.status,
        user.isAdmin ? 1 : 0,
        user.createdAt,
      );
      return user;
    },

    async getUserById(userId) {
      return userFromRow(database.prepare("SELECT * FROM users WHERE id = ?").get(userId));
    },

    async getUserByEmail(email) {
      return userFromRow(database.prepare(
        "SELECT * FROM users WHERE lower(email) = ?",
      ).get(email));
    },

    async listUsersByRoleAndStatus(role, status) {
      return database.prepare(
        "SELECT * FROM users WHERE role = ? AND status = ? ORDER BY created_at",
      ).all(role, status).map(userFromRow);
    },

    async saveEvent(event) {
      insertUser(database, event.organizerId);
      database.prepare(`
        INSERT INTO events (id, organizer_id, title, city, venue, starts_at, status)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          organizer_id = excluded.organizer_id,
          title = excluded.title,
          city = excluded.city,
          venue = excluded.venue,
          starts_at = excluded.starts_at,
          status = excluded.status
      `).run(
        event.id,
        event.organizerId,
        event.title,
        event.city,
        event.venue,
        event.startsAt,
        event.status,
      );
      return event;
    },

    async getEvent(eventId) {
      const row = database.prepare("SELECT * FROM events WHERE id = ?").get(eventId);
      return row ? eventFromRow(row, listTiersForEvent(eventId).map((tier) => tier.id)) : undefined;
    },

    async listEvents() {
      return database.prepare("SELECT * FROM events").all().map((row) =>
        eventFromRow(row, listTiersForEvent(row.id).map((tier) => tier.id)));
    },

    async listEventsByOrganizer(organizerId) {
      return database.prepare(
        "SELECT * FROM events WHERE organizer_id = ? ORDER BY starts_at",
      ).all(organizerId).map((row) =>
        eventFromRow(row, listTiersForEvent(row.id).map((tier) => tier.id)));
    },

    async saveTier(tier) {
      database.prepare(`
        INSERT INTO ticket_tiers (id, event_id, name, price_in_kobo, capacity, sold)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          event_id = excluded.event_id,
          name = excluded.name,
          price_in_kobo = excluded.price_in_kobo,
          capacity = excluded.capacity,
          sold = excluded.sold
      `).run(tier.id, tier.eventId, tier.name, tier.priceInKobo, tier.capacity, tier.sold);
      return tier;
    },

    async getTier(tierId) {
      return getTier(tierId);
    },

    async listTiersForEvent(eventId) {
      return listTiersForEvent(eventId);
    },

    async saveBooking(booking) {
      return saveBooking(booking);
    },

    async saveBookingWithSeatReservation(booking, quantity) {
      return inTransaction(database, () => {
        insertUser(database, booking.bookedBy);
        const result = database.prepare(`
          UPDATE ticket_tiers
          SET sold = sold + ?
          WHERE id = ? AND sold + ? <= capacity
        `).run(quantity, booking.tierId, quantity);
        if (Number(result.changes) !== 1) return false;
        insertBooking(database, booking);
        return true;
      });
    },

    async releaseSeats(tierId, quantity) {
      const result = database.prepare(`
        UPDATE ticket_tiers
        SET sold = sold - ?
        WHERE id = ? AND sold >= ?
      `).run(quantity, tierId, quantity);
      if (Number(result.changes) !== 1) {
        throw new DomainError("INVALID_STATE", "Cannot release more seats than are currently sold");
      }
      return getTier(tierId);
    },

    async claimBookingPayment(reference, userId, claimId, now) {
      return inTransaction(database, () => {
        const row = database.prepare("SELECT * FROM bookings WHERE reference = ?").get(reference);
        if (!row || row.booked_by !== userId) return { result: "not_found" };
        if (row.status !== "pending") return { result: "invalid_state" };
        const expiresAt = row.expires_at
          ?? new Date(new Date(row.created_at).getTime() + 15 * 60 * 1000).toISOString();
        if (new Date(expiresAt).getTime() <= new Date(now).getTime()) {
          return { result: "expired" };
        }
        const claimed = database.prepare(`
          UPDATE bookings SET payment_claim = ?
          WHERE reference = ? AND status = 'pending'
            AND payment_claim IS NULL AND cancellation_claim IS NULL
        `).run(claimId, reference);
        return { result: Number(claimed.changes) === 1 ? "claimed" : "invalid_state" };
      });
    },

    async completeBookingPayment(reference, claimId, paidAt) {
      const updated = database.prepare(`
        UPDATE bookings
        SET status = 'paid', paid_at = ?, payment_claim = NULL
        WHERE reference = ? AND status = 'pending' AND payment_claim = ?
      `).run(paidAt, reference, claimId);
      return Number(updated.changes) === 1 ? getBookingByReference(reference) : undefined;
    },

    async releaseBookingPaymentClaim(reference, claimId) {
      database.prepare(`
        UPDATE bookings SET payment_claim = NULL
        WHERE reference = ? AND status = 'pending' AND payment_claim = ?
      `).run(reference, claimId);
    },

    async claimBookingCancellation(reference, userId, claimId) {
      return inTransaction(database, () => {
        const claimed = database.prepare(`
          UPDATE bookings SET cancellation_claim = ?
          WHERE reference = ? AND booked_by = ? AND status IN ('pending', 'paid')
            AND cancellation_claim IS NULL AND payment_claim IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM tickets WHERE tickets.booking_id = bookings.id
                AND tickets.refund_claim IS NOT NULL
            )
        `).run(claimId, reference, userId);
        return Number(claimed.changes) === 1;
      });
    },

    async releaseBookingCancellationClaim(reference, claimId) {
      database.prepare(`
        UPDATE bookings SET cancellation_claim = NULL
        WHERE reference = ? AND cancellation_claim = ?
      `).run(reference, claimId);
    },

    async completeBookingCancellation(booking, claimId, releasedSeats, now, offerExpiresAt) {
      return inTransaction(database, () => {
        const claimed = database.prepare(`
          SELECT id FROM bookings
          WHERE reference = ? AND cancellation_claim = ? AND status IN ('pending', 'paid')
        `).get(booking.reference, claimId);
        if (!claimed) return { completed: false, offers: [] };
        const offers = allocateFreedSeats(
          database,
          booking.tierId,
          releasedSeats,
          now,
          offerExpiresAt,
        );
        insertBooking(database, booking);
        database.prepare(`
          UPDATE bookings SET cancellation_claim = NULL, payment_claim = NULL
          WHERE id = ?
        `).run(booking.id);
        return { completed: true, booking: getBookingByReference(booking.reference), offers };
      });
    },

    async claimTicketRefund(reference, userId, ticketId, claimId) {
      return inTransaction(database, () => {
        const updated = database.prepare(`
          UPDATE tickets SET refund_claim = ?
          WHERE id = ? AND status = 'valid'
            AND booking_id = (
              SELECT id FROM bookings
              WHERE reference = ? AND booked_by = ? AND status = 'paid'
                AND cancellation_claim IS NULL
            )
            AND refund_claim IS NULL
        `).run(claimId, ticketId, reference, userId);
        return Number(updated.changes) === 1;
      });
    },

    async releaseTicketRefundClaim(ticketId, claimId) {
      database.prepare(`
        UPDATE tickets SET refund_claim = NULL
        WHERE id = ? AND status = 'valid' AND refund_claim = ?
      `).run(ticketId, claimId);
    },

    async completeTicketRefund(booking, ticketId, claimId, refundedAt, offerExpiresAt) {
      return inTransaction(database, () => {
        const ticketUpdate = database.prepare(`
          UPDATE tickets
          SET status = 'refunded', refunded_at = ?, refund_claim = NULL
          WHERE id = ? AND booking_id = ? AND status = 'valid' AND refund_claim = ?
        `).run(refundedAt, ticketId, booking.id, claimId);
        if (Number(ticketUpdate.changes) !== 1) return { completed: false, offers: [] };

        const offers = allocateFreedSeats(database, booking.tierId, 1, refundedAt, offerExpiresAt);
        database.prepare(`
          UPDATE bookings
          SET refunded_amount_in_kobo = refunded_amount_in_kobo + ?
          WHERE id = ? AND status = 'paid'
        `).run(booking.tickets.find((ticket) => ticket.id === ticketId).priceInKobo, booking.id);
        const remaining = database.prepare(`
          SELECT COUNT(*) AS count FROM tickets
          WHERE booking_id = ? AND status = 'valid'
        `).get(booking.id).count;
        if (Number(remaining) === 0) {
          database.prepare("UPDATE bookings SET status = 'refunded' WHERE id = ? AND status = 'paid'")
            .run(booking.id);
        }
        return {
          completed: true,
          booking: getBookingByReference(booking.reference),
          offers,
        };
      });
    },

    async joinWaitlist(entry) {
      return inTransaction(database, () => {
        const duplicate = database.prepare(`
          SELECT id FROM waitlist_entries
          WHERE tier_id = ? AND user_id = ? AND status IN ('waiting', 'offered')
        `).get(entry.tierId, entry.userId);
        if (duplicate) return { result: "already_on_waitlist" };
        const tier = getTier(entry.tierId);
        if (!tier) return { result: "not_found" };
        if (tier.sold < tier.capacity) return { result: "not_sold_out" };
        database.prepare(`
          INSERT INTO waitlist_entries
            (id, tier_id, user_id, first_name, last_name, status, created_at)
          VALUES (?, ?, ?, ?, ?, 'waiting', ?)
        `).run(
          entry.id,
          entry.tierId,
          entry.userId,
          entry.firstName,
          entry.lastName,
          entry.createdAt,
        );
        return {
          result: "joined",
          entry: waitlistEntryFromRow(
            database.prepare("SELECT * FROM waitlist_entries WHERE id = ?").get(entry.id),
          ),
        };
      });
    },

    async listWaitlistOffers(userId) {
      return database.prepare(`
        SELECT w.*, t.name AS tier_name, e.id AS event_id, e.title AS event_title,
          e.city AS event_city, e.starts_at AS event_starts_at
        FROM waitlist_entries w
        JOIN ticket_tiers t ON t.id = w.tier_id
        JOIN events e ON e.id = t.event_id
        WHERE w.user_id = ? AND w.status = 'offered'
        ORDER BY w.offer_expires_at, w.created_at
      `).all(userId).map((row) => ({
        ...waitlistEntryFromRow(row),
        tier: { id: row.tier_id, name: row.tier_name },
        event: {
          id: row.event_id,
          title: row.event_title,
          city: row.event_city,
          startsAt: row.event_starts_at,
        },
      }));
    },

    async acceptWaitlistOffer(entryId, userId, booking, now) {
      return inTransaction(database, () => {
        const entry = database.prepare(`
          SELECT * FROM waitlist_entries
          WHERE id = ? AND user_id = ? AND status = 'offered'
        `).get(entryId, userId);
        if (!entry) return { result: "not_found" };
        if (!entry.offer_expires_at || new Date(entry.offer_expires_at).getTime() <= new Date(now).getTime()) {
          return { result: "expired" };
        }
        insertBooking(database, booking);
        const updated = database.prepare(`
          UPDATE waitlist_entries
          SET status = 'accepted', booking_reference = ?
          WHERE id = ? AND user_id = ? AND status = 'offered'
            AND offer_expires_at > ?
        `).run(booking.reference, entryId, userId, now);
        if (Number(updated.changes) !== 1) {
          throw new DomainError("OFFER_EXPIRED", "This waitlist offer has expired");
        }
        return { result: "accepted", booking: getBookingByReference(booking.reference) };
      });
    },

    async expireWaitlistOffers(now, offerExpiresAt) {
      return inTransaction(database, () => {
        const expired = database.prepare(`
          SELECT * FROM waitlist_entries
          WHERE status = 'offered' AND offer_expires_at <= ?
          ORDER BY offer_expires_at, created_at
        `).all(now);
        const nextOffers = [];
        for (const entry of expired) {
          const updated = database.prepare(`
            UPDATE waitlist_entries SET status = 'expired'
            WHERE id = ? AND status = 'offered' AND offer_expires_at <= ?
          `).run(entry.id, now);
          if (Number(updated.changes) !== 1) continue;
          nextOffers.push(...allocateFreedSeats(database, entry.tier_id, 1, now, offerExpiresAt));
        }
        return nextOffers;
      });
    },

    async expirePendingBookings(now, offerExpiresAt) {
      return inTransaction(database, () => {
        const expired = database.prepare(`
          SELECT * FROM bookings
          WHERE status = 'pending' AND payment_claim IS NULL AND cancellation_claim IS NULL
            AND julianday(COALESCE(expires_at, datetime(created_at, '+15 minutes'))) <= julianday(?)
          ORDER BY created_at
        `).all(now);
        const cancelled = [];
        const offers = [];
        for (const row of expired) {
          const updated = database.prepare(`
            UPDATE bookings SET status = 'cancelled'
            WHERE id = ? AND status = 'pending'
              AND payment_claim IS NULL AND cancellation_claim IS NULL
              AND julianday(COALESCE(expires_at, datetime(created_at, '+15 minutes'))) <= julianday(?)
          `).run(row.id, now);
          if (Number(updated.changes) !== 1) continue;
          const ticketCount = database.prepare(
            "SELECT COUNT(*) AS count FROM tickets WHERE booking_id = ? AND status = 'valid'",
          ).get(row.id).count;
          database.prepare(`
            UPDATE tickets SET status = 'cancelled'
            WHERE booking_id = ? AND status = 'valid'
          `).run(row.id);
          offers.push(...allocateFreedSeats(database, row.tier_id, Number(ticketCount), now, offerExpiresAt));
          cancelled.push(row.reference);
        }
        return { cancelled, offers };
      });
    },

    async getBookingByReference(reference) {
      return getBookingByReference(reference);
    },

    async checkInBooking(reference, eventId, checkedInAt) {
      const updated = database.prepare(`
        UPDATE bookings
        SET status = 'checked_in', checked_in_at = ?
        WHERE reference = ? AND status = 'paid'
          AND EXISTS (
            SELECT 1 FROM ticket_tiers
            WHERE ticket_tiers.id = bookings.tier_id
              AND ticket_tiers.event_id = ?
          )
          AND EXISTS (
            SELECT 1 FROM tickets
            WHERE tickets.booking_id = bookings.id AND tickets.status = 'valid'
          )
      `).run(checkedInAt, reference, eventId);
      if (Number(updated.changes) === 1) {
        const row = database.prepare(`
          SELECT events.title AS event_title
          FROM bookings
          JOIN ticket_tiers ON ticket_tiers.id = bookings.tier_id
          JOIN events ON events.id = ticket_tiers.event_id
          WHERE bookings.reference = ?
        `).get(reference);
        return { result: "checked_in", eventTitle: row.event_title, checkedInAt };
      }

      const row = database.prepare(`
        SELECT bookings.status, bookings.checked_in_at, events.id AS event_id
        FROM bookings
        JOIN ticket_tiers ON ticket_tiers.id = bookings.tier_id
        JOIN events ON events.id = ticket_tiers.event_id
        WHERE bookings.reference = ?
      `).get(reference);
      if (!row || row.event_id !== eventId) return { result: "invalid" };
      if (row.status === "checked_in" && row.checked_in_at) {
        return { result: "duplicate", checkedInAt: row.checked_in_at };
      }
      return { result: "invalid" };
    },

    async listBookingsByUser(userId) {
      const references = database.prepare(
        "SELECT reference FROM bookings WHERE booked_by = ? ORDER BY created_at DESC",
      ).all(userId);
      return references.map(({ reference }) => getBookingByReference(reference));
    },

    close() {
      database.close();
    },
  };
}
