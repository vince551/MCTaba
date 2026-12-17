export async function up(pgm) {
  pgm.createTable('renewal_requests', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    library_id: { type: 'uuid', notNull: true, references: 'libraries(id)', onDelete: 'CASCADE' },
    reader_id: { type: 'uuid', notNull: true, references: 'readers(id)', onDelete: 'CASCADE' },
    loan_id: { type: 'uuid', notNull: true, references: 'loans(id)', onDelete: 'CASCADE' },
    requested_by_user_id: { type: 'uuid', notNull: true, references: 'users(id)', onDelete: 'CASCADE' },
    status: { type: 'varchar(20)', notNull: true, default: 'pending' },
    message: { type: 'varchar(500)' },
    decision_note: { type: 'varchar(500)' },
    decided_by_user_id: { type: 'uuid', references: 'users(id)', onDelete: 'SET NULL' },
    decided_at: { type: 'timestamptz' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
  });
  pgm.addConstraint('renewal_requests', 'renewal_requests_status_check', {
    check: "status IN ('pending', 'approved', 'declined')",
  });
  pgm.createIndex('renewal_requests', ['library_id', 'status', 'created_at'], {
    name: 'renewal_requests_library_status_created_idx',
  });
  pgm.createIndex('renewal_requests', ['loan_id'], {
    name: 'renewal_requests_one_pending_per_loan_idx',
    unique: true,
    where: "status = 'pending'",
  });
}

export async function down(pgm) {
  pgm.dropTable('renewal_requests');
}
