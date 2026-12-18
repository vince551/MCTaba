export async function up(pgm) {
  pgm.dropConstraint('book_copies', 'book_copies_status_check');
  pgm.addConstraint('book_copies', 'book_copies_status_check', {
    check: "status IN ('available', 'reserved', 'borrowed', 'lost', 'damaged', 'withdrawn')",
  });

  pgm.createTable('book_reservations', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    library_id: { type: 'uuid', notNull: true, references: 'libraries(id)', onDelete: 'CASCADE' },
    book_id: { type: 'uuid', notNull: true, references: 'books(id)', onDelete: 'CASCADE' },
    reader_id: { type: 'uuid', notNull: true, references: 'readers(id)', onDelete: 'CASCADE' },
    held_copy_id: { type: 'uuid', references: 'book_copies(id)', onDelete: 'SET NULL' },
    status: { type: 'varchar(20)', notNull: true, default: 'queued' },
    message: { type: 'varchar(500)' },
    hold_expires_at: { type: 'timestamptz' },
    fulfilled_at: { type: 'timestamptz' },
    cancelled_at: { type: 'timestamptz' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
  });
  pgm.addConstraint('book_reservations', 'book_reservations_status_check', {
    check: "status IN ('queued', 'ready', 'fulfilled', 'cancelled', 'expired')",
  });
  pgm.createIndex('book_reservations', ['library_id', 'book_id', 'status', 'created_at'], {
    name: 'book_reservations_queue_idx',
  });
  pgm.createIndex('book_reservations', ['library_id', 'reader_id', 'book_id'], {
    name: 'book_reservations_one_open_per_reader_book',
    unique: true,
    where: "status IN ('queued', 'ready')",
  });
  pgm.createIndex('book_reservations', 'held_copy_id', {
    name: 'book_reservations_one_hold_per_copy',
    unique: true,
    where: "status = 'ready' AND held_copy_id IS NOT NULL",
  });
}

export async function down(pgm) {
  pgm.sql("UPDATE book_copies SET status = 'available', updated_at = CURRENT_TIMESTAMP WHERE status = 'reserved'");
  pgm.dropTable('book_reservations');
  pgm.dropConstraint('book_copies', 'book_copies_status_check');
  pgm.addConstraint('book_copies', 'book_copies_status_check', {
    check: "status IN ('available', 'borrowed', 'lost', 'damaged', 'withdrawn')",
  });
}
