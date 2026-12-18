import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../database/pool.js';

export const circulationRouter = Router({ mergeParams: true });

const uuidSchema = z.string().uuid();
const checkoutSchema = z.object({
  copy_id: uuidSchema,
  reader_id: uuidSchema,
  due_at: z.string().datetime({ offset: true }),
});
const renewSchema = z.object({ due_at: z.string().datetime({ offset: true }) });

async function getMembership(libraryId, userId) {
  const result = await pool.query(
    `SELECT m.role
     FROM memberships m
     JOIN libraries l ON l.id = m.library_id
     WHERE m.library_id = $1 AND m.user_id = $2
       AND m.status = 'active' AND l.status = 'active'
     LIMIT 1`,
    [libraryId, userId],
  );
  return result.rows[0] || null;
}

function validLibraryId(request, response) {
  if (!uuidSchema.safeParse(request.params.libraryId).success) {
    response.status(400).json({ error: 'A valid library ID is required.' });
    return false;
  }
  return true;
}

async function notifyReservationReady(client, libraryId, reservationId) {
  await client.query(
    `INSERT INTO notifications
       (library_id, recipient_user_id, reservation_id, notification_type, title, message, scheduled_for)
     SELECT $1, m.user_id, $2, 'reservation_ready', 'Reserved book ready for collection',
            'A returned copy has been assigned to the next reader in the reservation queue.',
            (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Nairobi')::date
     FROM memberships m
     WHERE m.library_id = $1 AND m.status = 'active'
       AND m.role IN ('owner', 'admin', 'librarian', 'staff')
     ON CONFLICT (library_id, recipient_user_id, reservation_id, notification_type, scheduled_for)
       WHERE reservation_id IS NOT NULL DO NOTHING`,
    [libraryId, reservationId],
  );
}

function canManage(role) {
  return ['owner', 'admin', 'librarian', 'staff'].includes(role);
}


circulationRouter.get('/libraries/:libraryId/copies', async (request, response, next) => {
  if (!validLibraryId(request, response)) return;
  try {
    const membership = await getMembership(request.params.libraryId, request.user.id);
    if (!membership) return response.status(404).json({ error: 'Library workspace not found.' });
    const result = await pool.query(
      `SELECT c.id, c.book_id, c.barcode, c.status, c.created_at,
              br.reader_id AS reserved_for_reader_id
       FROM book_copies c
       JOIN books b ON b.id = c.book_id AND b.library_id = c.library_id
       LEFT JOIN book_reservations br
         ON br.held_copy_id = c.id AND br.library_id = c.library_id AND br.status = 'ready'
       WHERE c.library_id = $1 AND b.status = 'active'
       ORDER BY c.created_at DESC`,
      [request.params.libraryId],
    );
    return response.status(200).json({ data: result.rows });
  } catch (error) {
    return next(error);
  }
});

circulationRouter.get('/libraries/:libraryId/loans', async (request, response, next) => {
  if (!validLibraryId(request, response)) return;
  try {
    const membership = await getMembership(request.params.libraryId, request.user.id);
    if (!membership) return response.status(404).json({ error: 'Library workspace not found.' });
    const result = await pool.query(
      `SELECT l.id, l.library_id, l.copy_id, l.reader_id, l.due_at, l.returned_at, l.status, l.created_at,
              jsonb_build_object(
                'id', c.id,
                'barcode', c.barcode,
                'status', c.status,
                'book', jsonb_build_object('id', b.id, 'title', b.title, 'author', b.author)
              ) AS copy,
              jsonb_build_object(
                'id', r.id,
                'name', r.name,
                'email', r.email,
                'type', r.type
              ) AS reader
       FROM loans l
       JOIN book_copies c ON c.id = l.copy_id AND c.library_id = l.library_id
       JOIN books b ON b.id = c.book_id AND b.library_id = c.library_id
       JOIN readers r ON r.id = l.reader_id AND r.library_id = l.library_id
       WHERE l.library_id = $1
       ORDER BY CASE WHEN l.status = 'active' THEN 0 ELSE 1 END, l.due_at ASC, l.created_at DESC
       LIMIT 500`,
      [request.params.libraryId],
    );
    return response.status(200).json({ data: result.rows });
  } catch (error) {
    return next(error);
  }
});

circulationRouter.post('/libraries/:libraryId/loans/checkout', async (request, response, next) => {
  if (!validLibraryId(request, response)) return;
  const parsed = checkoutSchema.safeParse(request.body);
  if (!parsed.success || new Date(parsed.data?.due_at || 0).getTime() <= Date.now()) {
    return response.status(400).json({ error: 'Choose a valid copy, an active reader and a future due date.' });
  }

  let membership;
  try {
    membership = await getMembership(request.params.libraryId, request.user.id);
  } catch (error) {
    return next(error);
  }
  if (!membership) return response.status(404).json({ error: 'Library workspace not found.' });
  if (!canManage(membership.role)) {
    return response.status(403).json({ error: 'You do not have permission to check out books.' });
  }

  const client = await pool.connect();
  try {
    const { copy_id, reader_id, due_at } = parsed.data;
    await client.query('BEGIN');
    const eligible = await client.query(
      `SELECT c.id AS copy_id, c.book_id, c.barcode, b.title, b.author,
              r.id AS reader_id, r.name AS reader_name, r.email AS reader_email, r.type AS reader_type
       FROM book_copies c
       JOIN books b ON b.id = c.book_id AND b.library_id = c.library_id
       JOIN readers r ON r.id = $3 AND r.library_id = c.library_id
       WHERE c.library_id = $1 AND c.id = $2
         AND (c.status = 'available' OR (c.status = 'reserved' AND EXISTS (SELECT 1 FROM book_reservations br WHERE br.library_id = c.library_id AND br.book_id = b.id AND br.held_copy_id = c.id AND br.reader_id = r.id AND br.status = 'ready' AND br.hold_expires_at > CURRENT_TIMESTAMP))) AND b.status = 'active' AND r.status = 'active'
       FOR UPDATE OF c`,
      [request.params.libraryId, copy_id, reader_id],
    );
    if (!eligible.rows[0]) {
      await client.query('ROLLBACK');
      return response.status(409).json({ error: 'This copy is unavailable, or the reader is not active in this library.' });
    }

    const copy = eligible.rows[0];
    const policyResult = await client.query('SELECT loan_period_days, max_active_loans FROM libraries WHERE id = $1', [request.params.libraryId]);
    const policy = policyResult.rows[0] || { loan_period_days: 14, max_active_loans: 5 };
    const requestedDueAt = new Date(due_at);
    const maximumDueAt = Date.now() + Number(policy.loan_period_days) * 24 * 60 * 60 * 1000;
    if (requestedDueAt.getTime() > maximumDueAt + 60 * 1000) {
      await client.query('ROLLBACK');
      return response.status(400).json({ error: 'The due date exceeds this library’s configured loan period of ' + policy.loan_period_days + ' days.' });
    }
    const activeLoans = await client.query('SELECT COUNT(*)::int AS count FROM loans WHERE library_id = $1 AND reader_id = $2 AND status = $3', [request.params.libraryId, reader_id, 'active']);
    if (Number(activeLoans.rows[0].count) >= Number(policy.max_active_loans)) {
      await client.query('ROLLBACK');
      return response.status(409).json({ error: 'This reader has reached the library’s maximum of ' + policy.max_active_loans + ' active loans.' });
    }
    const inserted = await client.query(
      `INSERT INTO loans (library_id, copy_id, reader_id, checked_out_by, due_at)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, library_id, copy_id, reader_id, due_at, returned_at, status, created_at`,
      [request.params.libraryId, copy_id, reader_id, request.user.id, due_at],
    );
    await client.query(
      `UPDATE book_copies SET status = 'borrowed', updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND library_id = $2`,
      [copy_id, request.params.libraryId],
    );
    await client.query(
      `UPDATE book_reservations SET status = 'fulfilled', fulfilled_at = CURRENT_TIMESTAMP,
       updated_at = CURRENT_TIMESTAMP
       WHERE library_id = $1 AND held_copy_id = $2 AND reader_id = $3 AND status = 'ready'`,
      [request.params.libraryId, copy_id, reader_id],
    );
    await client.query(
      `INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, 'loan.checked_out', 'loan', $3, $4::jsonb)`,
      [request.params.libraryId, request.user.id, inserted.rows[0].id, JSON.stringify({ copy_id, reader_id })],
    );
    await client.query('COMMIT');

    return response.status(201).json({
      data: {
        ...inserted.rows[0],
        copy: {
          id: copy.copy_id,
          barcode: copy.barcode,
          status: 'borrowed',
          book: { id: copy.book_id, title: copy.title, author: copy.author },
        },
        reader: { id: copy.reader_id, name: copy.reader_name, email: copy.reader_email, type: copy.reader_type },
      },
    });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') {
      return response.status(409).json({ error: 'This physical copy already has an active loan.' });
    }
    return next(error);
  } finally {
    client.release();
  }
});


circulationRouter.post('/libraries/:libraryId/loans/:loanId/renew', async (request, response, next) => {
  if (!validLibraryId(request, response)) return;
  if (!uuidSchema.safeParse(request.params.loanId).success) {
    return response.status(400).json({ error: 'A valid loan ID is required.' });
  }
  const parsed = renewSchema.safeParse(request.body);
  if (!parsed.success || new Date(parsed.data?.due_at || 0).getTime() <= Date.now()) {
    return response.status(400).json({ error: 'Choose a valid future due date.' });
  }
  let membership;
  try {
    membership = await getMembership(request.params.libraryId, request.user.id);
  } catch (error) {
    return next(error);
  }
  if (!membership) return response.status(404).json({ error: 'Library workspace not found.' });
  if (!canManage(membership.role)) {
    return response.status(403).json({ error: 'You do not have permission to renew loans.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const selected = await client.query(
      `SELECT id, due_at, status FROM loans
       WHERE id = $1 AND library_id = $2 FOR UPDATE`,
      [request.params.loanId, request.params.libraryId],
    );
    const loan = selected.rows[0];
    const renewPolicy = await client.query('SELECT allow_renewals FROM libraries WHERE id = $1', [request.params.libraryId]);
    if (renewPolicy.rows[0]?.allow_renewals === false) {
      await client.query('ROLLBACK');
      return response.status(403).json({ error: 'Loan renewals are disabled by this library.' });
    }
    if (!loan) {
      await client.query('ROLLBACK');
      return response.status(404).json({ error: 'Loan record not found.' });
    }
    if (loan.status !== 'active') {
      await client.query('ROLLBACK');
      return response.status(409).json({ error: 'Returned loans cannot be renewed.' });
    }
    const nextDueAt = new Date(parsed.data.due_at);
    if (nextDueAt <= new Date(loan.due_at)) {
      await client.query('ROLLBACK');
      return response.status(400).json({ error: 'The new due date must be later than the current due date.' });
    }
    const updated = await client.query(
      `UPDATE loans SET due_at = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND library_id = $3
       RETURNING id, due_at, status`,
      [nextDueAt.toISOString(), loan.id, request.params.libraryId],
    );
    await client.query(
      `INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, 'loan.renewed', 'loan', $3, $4::jsonb)`,
      [request.params.libraryId, request.user.id, loan.id, JSON.stringify({
        previous_due_at: loan.due_at, new_due_at: nextDueAt.toISOString(),
      })],
    );
    await client.query('COMMIT');
    return response.status(200).json({ data: updated.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    return next(error);
  } finally {
    client.release();
  }
});

circulationRouter.post('/libraries/:libraryId/loans/:loanId/return', async (request, response, next) => {
  if (!validLibraryId(request, response)) return;
  if (!uuidSchema.safeParse(request.params.loanId).success) {
    return response.status(400).json({ error: 'A valid loan ID is required.' });
  }
  let membership;
  try {
    membership = await getMembership(request.params.libraryId, request.user.id);
  } catch (error) {
    return next(error);
  }
  if (!membership) return response.status(404).json({ error: 'Library workspace not found.' });
  if (!canManage(membership.role)) {
    return response.status(403).json({ error: 'You do not have permission to process returns.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const selected = await client.query(
      `SELECT l.id, l.copy_id, l.status, c.book_id
       FROM loans l
       JOIN book_copies c ON c.id = l.copy_id AND c.library_id = l.library_id
       WHERE l.id = $1 AND l.library_id = $2
       FOR UPDATE OF l, c`,
      [request.params.loanId, request.params.libraryId],
    );
    const loan = selected.rows[0];
    if (!loan) {
      await client.query('ROLLBACK');
      return response.status(404).json({ error: 'Loan record not found.' });
    }
    if (loan.status !== 'active') {
      await client.query('ROLLBACK');
      return response.status(409).json({ error: 'This loan has already been returned.' });
    }

    const returnedAt = new Date().toISOString();
    await client.query(
      `UPDATE loans SET status = 'returned', returned_at = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND library_id = $3`,
      [returnedAt, loan.id, request.params.libraryId],
    );
    await client.query(
      `UPDATE book_copies SET status = 'available', updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND library_id = $2`,
      [loan.copy_id, request.params.libraryId],
    );
    const nextReservation = await client.query(
      `SELECT id FROM book_reservations
       WHERE library_id = $1 AND book_id = $2 AND status = 'queued'
       ORDER BY created_at ASC, id ASC
       LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [request.params.libraryId, loan.book_id],
    );
    if (nextReservation.rows[0]) {
      await client.query(
        `UPDATE book_reservations SET status = 'ready', held_copy_id = $1,
         hold_expires_at = CURRENT_TIMESTAMP + INTERVAL '72 hours',
         updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
        [loan.copy_id, nextReservation.rows[0].id],
      );
      await client.query(
        `UPDATE book_copies SET status = 'reserved', updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND library_id = $2`,
        [loan.copy_id, request.params.libraryId],
      );
      await notifyReservationReady(client, request.params.libraryId, nextReservation.rows[0].id);
    }
    await client.query(
      `INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id)
       VALUES ($1, $2, 'loan.returned', 'loan', $3)`,
      [request.params.libraryId, request.user.id, loan.id],
    );
    await client.query('COMMIT');
    return response.status(200).json({ data: { id: loan.id, status: 'returned', returned_at: returnedAt } });
  } catch (error) {
    await client.query('ROLLBACK');
    return next(error);
  } finally {
    client.release();
  }
});
