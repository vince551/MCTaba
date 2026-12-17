export async function up(pgm) {
  pgm.createTable('library_visits', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    library_id: { type: 'uuid', notNull: true, references: 'libraries(id)', onDelete: 'CASCADE' },
    reader_id: { type: 'uuid', notNull: true, references: 'readers(id)', onDelete: 'RESTRICT' },
    checked_in_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
    checked_out_at: { type: 'timestamptz' },
    checked_in_by: { type: 'uuid', references: 'users(id)', onDelete: 'SET NULL' },
    checked_out_by: { type: 'uuid', references: 'users(id)', onDelete: 'SET NULL' },
    note: { type: 'varchar(500)' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
  });
  pgm.addConstraint('library_visits', 'library_visits_checkout_after_checkin', {
    check: 'checked_out_at IS NULL OR checked_out_at >= checked_in_at',
  });
  pgm.createIndex('library_visits', ['library_id', 'checked_in_at'], { name: 'library_visits_library_checked_in_idx' });
  pgm.createIndex('library_visits', ['library_id', 'reader_id', 'checked_in_at'], { name: 'library_visits_reader_history_idx' });
  pgm.createIndex('library_visits', ['library_id', 'reader_id'], {
    name: 'library_visits_one_open_visit_unique',
    unique: true,
    where: 'checked_out_at IS NULL',
  });
}

export async function down(pgm) {
  pgm.dropTable('library_visits');
}
