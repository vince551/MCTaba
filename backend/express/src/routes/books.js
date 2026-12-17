import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { pool } from '../database/pool.js';

export const booksRouter = Router({ mergeParams: true });

const createBookSchema = z.object({
  title: z.string().trim().min(1).max(240),
  author: z.string().trim().min(1).max(180),
  category: z.string().trim().min(1).max(80).default('Uncategorized'),
  isbn: z.string().trim().max(20).optional().nullable(),
  copies: z.coerce.number().int().min(1).max(300).default(1),
});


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

booksRouter.get('/libraries/:libraryId/books', async (request, response, next) => {
  try {
    const membership = await getMembership(request.params.libraryId, request.user.id);
    if (!membership) {
      return response.status(404).json({ error: 'Library workspace not found.' });
    }

    const result = await pool.query(
      `SELECT b.id, b.title, b.author, b.category, b.isbn, b.status,
              b.created_at,
              COUNT(c.id)::int AS total_copies,
              COUNT(c.id) FILTER (WHERE c.status = 'available')::int AS available_copies
       FROM books b
       LEFT JOIN book_copies c
         ON c.book_id = b.id AND c.library_id = b.library_id
       WHERE b.library_id = $1 AND b.status = 'active'
       GROUP BY b.id
       ORDER BY b.created_at DESC, b.title ASC`,
      [request.params.libraryId],
    );
    return response.status(200).json({ data: result.rows });
  } catch (error) {
    return next(error);
  }
});

booksRouter.post('/libraries/:libraryId/books', async (request, response, next) => {
  const parsed = createBookSchema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({
      error: 'Please provide a valid book title, author and copy count.',
      details: parsed.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }

  const totalCopies = parsed.data.books.reduce((total, book) => total + book.copies, 0);
  if (totalCopies > 2000) return response.status(400).json({ error: 'A single import can create up to 2,000 physical copies.' });

  const client = await pool.connect();
  try {
    const membership = await getMembership(request.params.libraryId, request.user.id);
    if (!membership) {
      return response.status(404).json({ error: 'Library workspace not found.' });
    }
    if (!['owner', 'admin', 'librarian', 'staff'].includes(membership.role)) {
      return response.status(403).json({ error: 'You do not have permission to add books to this library.' });
    }

    const { title, author, category, isbn, copies } = parsed.data;
    await client.query('BEGIN');
    const inserted = await client.query(
      `INSERT INTO books (library_id, title, author, category, isbn, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, title, author, category, isbn, status, created_at`,
      [request.params.libraryId, title, author, category, isbn || null, request.user.id],
    );
    const book = inserted.rows[0];

    for (let index = 0; index < copies; index += 1) {
      const barcode = `MCT-${randomUUID().replaceAll('-', '').slice(0, 16).toUpperCase()}`;
      await client.query(
        `INSERT INTO book_copies (library_id, book_id, barcode)
         VALUES ($1, $2, $3)`,
        [request.params.libraryId, book.id, barcode],
      );
    }

    await client.query(
      `INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, 'book.created', 'book', $3, $4::jsonb)`,
      [
        request.params.libraryId,
        request.user.id,
        book.id,
        JSON.stringify({ copies_created: copies, title: book.title }),
      ],
    );
    await client.query('COMMIT');

    return response.status(201).json({
      data: {
        ...book,
        total_copies: copies,
        available_copies: copies,
      },
    });
  } catch (error) {
    await client.query('ROLLBACK');
    return next(error);
  } finally {
    client.release();
  }
});


const importBooksSchema = z.object({ books: z.array(createBookSchema).min(1).max(250) });

booksRouter.post('/libraries/:libraryId/books/import', async (request, response, next) => {
  if (!z.string().uuid().safeParse(request.params.libraryId).success) {
    return response.status(400).json({ error: 'A valid library ID is required.' });
  }
  const parsed = importBooksSchema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({
      error: 'The import must contain between 1 and 250 valid book rows.',
      details: parsed.error.issues.slice(0, 30).map((issue) => ({
        row: issue.path[1] == null ? null : Number(issue.path[1]) + 2,
        field: issue.path.slice(2).join('.'),
        message: issue.message,
      })),
    });
  }

  const client = await pool.connect();
  try {
    const membership = await getMembership(request.params.libraryId, request.user.id);
    if (!membership) return response.status(404).json({ error: 'Library workspace not found.' });
    if (!['owner', 'admin', 'librarian', 'staff'].includes(membership.role)) {
      return response.status(403).json({ error: 'You do not have permission to import books.' });
    }

    await client.query('BEGIN');
    const seenIsbns = new Set();
    let imported = 0;
    let skipped = 0;
    const skippedRows = [];
    for (let index = 0; index < parsed.data.books.length; index += 1) {
      const bookInput = parsed.data.books[index];
      const normalizedIsbn = bookInput.isbn?.replaceAll(/[- ]/g, '').toUpperCase() || null;
      if (normalizedIsbn) {
        if (seenIsbns.has(normalizedIsbn)) {
          skipped += 1;
          skippedRows.push({ row: index + 2, reason: 'Duplicate ISBN in this file.' });
          continue;
        }
        seenIsbns.add(normalizedIsbn);
        const existing = await client.query(
          `SELECT id FROM books
           WHERE library_id = $1 AND status = 'active'
             AND regexp_replace(upper(coalesce(isbn, '')), '[- ]', '', 'g') = $2
           LIMIT 1`,
          [request.params.libraryId, normalizedIsbn],
        );
        if (existing.rowCount) {
          skipped += 1;
          skippedRows.push({ row: index + 2, reason: 'ISBN already exists in this library.' });
          continue;
        }
      }

      const inserted = await client.query(
        `INSERT INTO books (library_id, title, author, category, isbn, created_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [request.params.libraryId, bookInput.title, bookInput.author, bookInput.category, bookInput.isbn || null, request.user.id],
      );
      const copyValues = [];
      const copyParams = [];
      for (let copy = 0; copy < bookInput.copies; copy += 1) {
        const offset = copy * 3;
        copyValues.push(`(${offset + 1}, ${offset + 2}, ${offset + 3})`);
        copyParams.push(
          request.params.libraryId,
          inserted.rows[0].id,
          `MCT-${randomUUID().replaceAll('-', '').slice(0, 16).toUpperCase()}`,
        );
      }
      await client.query(
        `INSERT INTO book_copies (library_id, book_id, barcode) VALUES ${copyValues.join(', ')}`,
        copyParams,
      );
      imported += 1;
    }

    if (imported > 0) {
      await client.query(
        `INSERT INTO audit_logs (library_id, actor_user_id, action, resource_type, metadata)
         VALUES ($1, $2, 'books.imported', 'book', $3::jsonb)`,
        [request.params.libraryId, request.user.id, JSON.stringify({ imported, skipped, source: 'csv' })],
      );
    }
    await client.query('COMMIT');
    return response.status(200).json({ data: { imported, skipped, skipped_rows: skippedRows } });
  } catch (error) {
    await client.query('ROLLBACK');
    return next(error);
  } finally {
    client.release();
  }
});
