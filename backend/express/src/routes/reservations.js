import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../database/pool.js';

export const reservationsRouter = Router();
const uuid = z.string().uuid();
const requestSchema = z.object({
  reader_id: uuid,
  book_id: uuid,
  message: z.string().trim().max(500).optional().default(''),
});

async function membership(libraryId, userId) {
  const result = await pool.query(
    `SELECT m.role FROM memberships m
     JOIN libraries l ON l.id = m.library_id
     WHERE m.library_id = $1 AND m.user_id = $2
       AND m.status = 'active' AND l.status = 'active'`,
    [libraryId, userId],
  );
  return result.rows[0] || null;
}

async function notifyLibraryStaff(client, libraryId, reservationId, type, title, message) {
  await client.query(
    `INSERT INTO notifications
       (library_id, recipient_user_id, reservation_id, notification_type, title, message, scheduled_for)
     SELECT $1, m.user_id, $2, $3, $4, $5,
            (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Nairobi')::date
     FROM memberships m
     WHERE m.library_id = $1 AND m.status = 'active'
       AND m.role IN ('owner', 'admin', 'librarian', 'staff')
     ON CONFLICT (library_id, recipient_user_id, reservation_id, notification_type, scheduled_for)
       WHERE reservation_id IS NOT NULL DO NOTHING`,
    [libraryId, reservationId, type, title, message],
  );
}

async function promoteNext(client, libraryId, bookId, copyId) {
  const next = await client.query(
    `SELECT id FROM book_reservations
     WHERE library_id = $1 AND book_id = $2 AND status = 'queued'
     ORDER BY created_at ASC, id ASC
     LIMIT 1 FOR UPDATE SKIP LOCKED`,
    [libraryId, bookId],
  );
  if (!next.rows[0]) return null;
  const updated = await client.query(
    `UPDATE book_reservations
     SET status = 'ready', held_copy_id = $1,
         hold_expires_at = CURRENT_TIMESTAMP + INTERVAL '72 hours',
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $2
     RETURNING id, reader_id, hold_expires_at`,
    [copyId, next.rows[0].id],
  );
  await client.query(
    `UPDATE book_copies SET status = 'reserved', updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND library_id = $2`,
    [copyId, libraryId],
  );
  const promoted = updated.rows[0] || null;
  if (promoted) {
    await notifyLibraryStaff(client, libraryId, promoted.id, 'reservation_ready',
      'Reserved book ready for collection', 'A returned copy has been assigned to the next reader in the reservation queue.');
  }
  return promoted;
}

async function releaseExpiredHolds(client, libraryId, bookId) {
  const expired = await client.query(
    `SELECT id, held_copy_id FROM book_reservations
     WHERE library_id = $1 AND book_id = $2 AND status = 'ready'
       AND hold_expires_at <= CURRENT_TIMESTAMP
     FOR UPDATE`,
    [libraryId, bookId],
  );
  for (const hold of expired.rows) {
    await notifyLibraryStaff(client, libraryId, hold.id, 'reservation_expired',
      'Reservation hold expired', 'A collection window ended. The copy has been released to the next reader in the queue.');
    await client.query(
      `UPDATE book_reservations SET status = 'expired', held_copy_id = NULL,
       updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [hold.id],
    );
    if (!hold.held_copy_id) continue;
    await client.query(
      `UPDATE book_copies SET status = 'available', updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND library_id = $2 AND status = 'reserved'`,
      [hold.held_copy_id, libraryId],
    );
    await promoteNext(client, libraryId, bookId, hold.held_copy_id);
  }
}

async function expireLibraryHolds(client, libraryId) {
  const expired = await client.query(
    `SELECT id, book_id, held_copy_id FROM book_reservations
     WHERE library_id = $1 AND status = 'ready'
       AND hold_expires_at <= CURRENT_TIMESTAMP
     FOR UPDATE`,
    [libraryId],
  );
  for (const hold of expired.rows) {
    await notifyLibraryStaff(client, libraryId, hold.id, 'reservation_expired',
      'Reservation hold expired', 'A collection window ended. The copy has been released to the next reader in the queue.');
    await client.query(
      `UPDATE book_reservations SET status = 'expired', held_copy_id = NULL,
       updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [hold.id],
    );
    if (!hold.held_copy_id) continue;
    await client.query(
      `UPDATE book_copies SET status = 'available', updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND library_id = $2 AND status = 'reserved'`,
      [hold.held_copy_id, libraryId],
    );
    await promoteNext(client, libraryId, hold.book_id, hold.held_copy_id);
  }
}

reservationsRouter.get('/reader/portal/catalogue', async (request, response, next) => {
  if (!request.user?.email_verified_at) return response.status(403).json({ error: 'Verify your email address before browsing library catalogues.' });
  const email = String(request.user.email || '').trim().toLowerCase();
  try {
    const result = await pool.query(
      `SELECT r.id AS reader_id, r.library_id, l.name AS library_name,
              b.id AS book_id, b.title, b.author, b.category, b.isbn,
              COUNT(c.id)::int AS total_copies,
              COUNT(c.id) FILTER (WHERE c.status = 'available')::int AS available_copies,
              EXISTS (
                SELECT 1 FROM book_reservations br
                WHERE br.library_id = r.library_id AND br.reader_id = r.id
                  AND br.book_id = b.id AND br.status IN ('queued', 'ready')
              ) AS has_active_reservation
       FROM readers r
       JOIN libraries l ON l.id = r.library_id AND l.status = 'active'
       JOIN books b ON b.library_id = r.library_id AND b.status = 'active'
       LEFT JOIN book_copies c ON c.book_id = b.id AND c.library_id = b.library_id
       WHERE lower(r.email) = $1 AND r.status = 'active'
       GROUP BY r.id, r.library_id, l.name, b.id
       ORDER BY l.name, b.title LIMIT 500`,
      [email],
    );
    return response.status(200).json({ data: result.rows });
  } catch (error) { return next(error); }
});

reservationsRouter.get('/reader/portal/reservations', async (request, response, next) => {
  if (!request.user?.email_verified_at) return response.status(403).json({ error: 'Verify your email address before accessing reservations.' });
  const email = String(request.user.email || '').trim().toLowerCase();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const libraries = await client.query(
      `SELECT DISTINCT r.library_id FROM readers r
       JOIN libraries l ON l.id = r.library_id AND l.status = 'active'
       WHERE lower(r.email) = $1 AND r.status = 'active'`,
      [email],
    );
    for (const row of libraries.rows) await expireLibraryHolds(client, row.library_id);
    const result = await client.query(
      `SELECT br.id, br.library_id, br.book_id, br.status, br.message,
              br.hold_expires_at, br.created_at, b.title AS book_title,
              b.author AS book_author, l.name AS library_name
       FROM book_reservations br
       JOIN readers r ON r.id = br.reader_id AND r.library_id = br.library_id
       JOIN books b ON b.id = br.book_id AND b.library_id = br.library_id
       JOIN libraries l ON l.id = br.library_id
       WHERE lower(r.email) = $1
       ORDER BY br.created_at DESC LIMIT 200`,
      [email],
    );
    await client.query('COMMIT');
    return response.status(200).json({ data: result.rows });
  } catch (error) { await client.query('ROLLBACK'); return next(error); }
  finally { client.release(); }
});

reservationsRouter.post('/reader/portal/reservations', async (request, response, next) => {
  if (!request.user?.email_verified_at) return response.status(403).json({ error: 'Verify your email address before making a reservation.' });
  const parsed = requestSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: 'Choose a valid registered reader and book.' });
  const email = String(request.user.email || '').trim().toLowerCase();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const owned = await client.query(
      `SELECT r.id AS reader_id, r.library_id, b.id AS book_id
       FROM readers r JOIN books b ON b.library_id = r.library_id
       JOIN libraries l ON l.id = r.library_id AND l.status = 'active'
       WHERE r.id = $1 AND b.id = $2 AND lower(r.email) = $3
         AND r.status = 'active' AND b.status = 'active'
       FOR UPDATE OF r, b`,
      [parsed.data.reader_id, parsed.data.book_id, email],
    );
    if (!owned.rows[0]) {
      await client.query('ROLLBACK');
      return response.status(404).json({ error: 'An active reader and book matching your verified account were not found.' });
    }
    const { reader_id: readerId, library_id: libraryId, book_id: bookId } = owned.rows[0];
    await releaseExpiredHolds(client, libraryId, bookId);
    const existing = await client.query(
      `SELECT id FROM book_reservations
       WHERE library_id = $1 AND reader_id = $2 AND book_id = $3
         AND status IN ('queued', 'ready') LIMIT 1`,
      [libraryId, readerId, bookId],
    );
    if (existing.rows[0]) {
      await client.query('ROLLBACK');
      return response.status(409).json({ error: 'You already have an active reservation for this title.' });
    }
    const waiting = await client.query(
      `SELECT id FROM book_reservations
       WHERE library_id = $1 AND book_id = $2 AND status = 'queued'
       ORDER BY created_at ASC, id ASC LIMIT 1`,
      [libraryId, bookId],
    );
    const available = waiting.rows[0] ? { rows: [] } : await client.query(
      `SELECT id FROM book_copies
       WHERE library_id = $1 AND book_id = $2 AND status = 'available'
       ORDER BY created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [libraryId, bookId],
    );
    const copyId = available.rows[0]?.id || null;
    const inserted = await client.query(
      `INSERT INTO book_reservations
       (library_id, book_id, reader_id, held_copy_id, status, message, hold_expires_at)
       VALUES ($1, $2, $3, $4, $5, $6,
         CASE WHEN $5 = 'ready' THEN CURRENT_TIMESTAMP + INTERVAL '72 hours' ELSE NULL END)
       RETURNING id, status, hold_expires_at, created_at`,
      [libraryId, bookId, readerId, copyId, copyId ? 'ready' : 'queued', parsed.data.message || null],
    );
    if (copyId) {
      await client.query(
        `UPDATE book_copies SET status = 'reserved', updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND library_id = $2`,
        [copyId, libraryId],
      );
    }
    await notifyLibraryStaff(client, libraryId, inserted.rows[0].id, 'reservation_requested',
      'New book reservation', inserted.rows[0].status === 'ready'
        ? 'A reader reserved a title and a copy is ready for collection.'
        : 'A reader requested a title and is waiting in the reservation queue.');
    if (inserted.rows[0].status === 'ready') {
      await notifyLibraryStaff(client, libraryId, inserted.rows[0].id, 'reservation_ready',
        'Reserved book ready for collection', 'A copy is being held for a reader for 72 hours.');
    }
    await client.query(
      `INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, 'reservation.created', 'book_reservation', $3, $4::jsonb)`,
      [libraryId, request.user.id, inserted.rows[0].id, JSON.stringify({ reader_id: readerId, book_id: bookId, status: inserted.rows[0].status })],
    );
    await client.query('COMMIT');
    return response.status(201).json({ data: inserted.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') return response.status(409).json({ error: 'You already have an active reservation for this title.' });
    return next(error);
  } finally { client.release(); }
});

reservationsRouter.post('/reader/portal/reservations/:reservationId/cancel', async (request, response, next) => {
  if (!uuid.safeParse(request.params.reservationId).success) return response.status(400).json({ error: 'A valid reservation is required.' });
  if (!request.user?.email_verified_at) return response.status(403).json({ error: 'Verify your email address before cancelling reservations.' });
  const email = String(request.user.email || '').trim().toLowerCase();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const selected = await client.query(
      `SELECT br.id, br.library_id, br.book_id, br.held_copy_id, br.status
       FROM book_reservations br JOIN readers r ON r.id = br.reader_id AND r.library_id = br.library_id
       WHERE br.id = $1 AND lower(r.email) = $2
       FOR UPDATE OF br`,
      [request.params.reservationId, email],
    );
    const row = selected.rows[0];
    if (!row) { await client.query('ROLLBACK'); return response.status(404).json({ error: 'Reservation not found.' }); }
    if (!['queued', 'ready'].includes(row.status)) {
      await client.query('ROLLBACK');
      return response.status(409).json({ error: 'This reservation can no longer be cancelled.' });
    }
    await client.query(
      `UPDATE book_reservations SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP,
       held_copy_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [row.id],
    );
    if (row.held_copy_id) {
      await client.query(
        `UPDATE book_copies SET status = 'available', updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND library_id = $2 AND status = 'reserved'`,
        [row.held_copy_id, row.library_id],
      );
      await promoteNext(client, row.library_id, row.book_id, row.held_copy_id);
    }
    await client.query(
      `INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id)
       VALUES ($1, $2, 'reservation.cancelled', 'book_reservation', $3)`,
      [row.library_id, request.user.id, row.id],
    );
    await client.query('COMMIT');
    return response.status(200).json({ data: { id: row.id, status: 'cancelled' } });
  } catch (error) { await client.query('ROLLBACK'); return next(error); }
  finally { client.release(); }
});

reservationsRouter.post('/libraries/:libraryId/reservations/:reservationId/cancel', async (request, response, next) => {
  const { libraryId, reservationId } = request.params;
  if (!uuid.safeParse(libraryId).success || !uuid.safeParse(reservationId).success) return response.status(400).json({ error: 'Valid library and reservation IDs are required.' });
  try {
    const access = await membership(libraryId, request.user.id);
    if (!access) return response.status(404).json({ error: 'Library workspace not found.' });
    if (!['owner', 'admin', 'librarian', 'staff'].includes(access.role)) return response.status(403).json({ error: 'You cannot manage reservations.' });
  } catch (error) { return next(error); }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const selected = await client.query(
      `SELECT id, book_id, held_copy_id, status FROM book_reservations
       WHERE id = $1 AND library_id = $2 FOR UPDATE`,
      [reservationId, libraryId],
    );
    const row = selected.rows[0];
    if (!row) { await client.query('ROLLBACK'); return response.status(404).json({ error: 'Reservation not found.' }); }
    if (!['queued', 'ready'].includes(row.status)) {
      await client.query('ROLLBACK');
      return response.status(409).json({ error: 'This reservation is no longer active.' });
    }
    await client.query(
      `UPDATE book_reservations SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP,
       held_copy_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [row.id],
    );
    if (row.held_copy_id) {
      await client.query(
        `UPDATE book_copies SET status = 'available', updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND library_id = $2 AND status = 'reserved'`,
        [row.held_copy_id, libraryId],
      );
      await promoteNext(client, libraryId, row.book_id, row.held_copy_id);
    }
    await notifyLibraryStaff(client, libraryId, row.id, 'reservation_cancelled',
      'Reservation cancelled by staff', 'A library staff member cancelled this reservation.');
    await client.query(
      `INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id)
       VALUES ($1, $2, 'reservation.cancelled_by_staff', 'book_reservation', $3)`,
      [libraryId, request.user.id, row.id],
    );
    await client.query('COMMIT');
    return response.status(200).json({ data: { id: row.id, status: 'cancelled' } });
  } catch (error) { await client.query('ROLLBACK'); return next(error); }
  finally { client.release(); }
});

reservationsRouter.get('/libraries/:libraryId/reservations', async (request, response, next) => {
  const libraryId = request.params.libraryId;
  if (!uuid.safeParse(libraryId).success) return response.status(400).json({ error: 'A valid library ID is required.' });
  try {
    const access = await membership(libraryId, request.user.id);
    if (!access) return response.status(404).json({ error: 'Library workspace not found.' });
    if (!['owner', 'admin', 'librarian', 'staff'].includes(access.role)) return response.status(403).json({ error: 'You cannot manage reservations.' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await expireLibraryHolds(client, libraryId);
      const result = await client.query(
        `SELECT br.id, br.book_id, br.reader_id, br.status, br.message,
                br.hold_expires_at, br.created_at, b.title AS book_title,
                r.name AS reader_name, r.email AS reader_email,
                (SELECT COUNT(*)::int FROM book_reservations queued
                 WHERE queued.library_id = br.library_id AND queued.book_id = br.book_id
                   AND queued.status = 'queued' AND queued.created_at <= br.created_at) AS queue_position
         FROM book_reservations br
         JOIN books b ON b.id = br.book_id AND b.library_id = br.library_id
         JOIN readers r ON r.id = br.reader_id AND r.library_id = br.library_id
         WHERE br.library_id = $1
         ORDER BY CASE br.status WHEN 'ready' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END,
                  br.created_at ASC LIMIT 500`,
        [libraryId],
      );
      await client.query('COMMIT');
      return response.status(200).json({ data: result.rows });
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  } catch (error) { return next(error); }
});
