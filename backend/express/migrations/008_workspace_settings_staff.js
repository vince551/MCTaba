export async function up(pgm) {
  pgm.addColumns('libraries', {
    contact_email: { type: 'varchar(320)' },
    loan_period_days: { type: 'integer', notNull: true, default: 14 },
    max_active_loans: { type: 'integer', notNull: true, default: 5 },
    allow_renewals: { type: 'boolean', notNull: true, default: true },
  });
  pgm.addConstraint('libraries', 'libraries_loan_period_days_check', {
    check: 'loan_period_days BETWEEN 1 AND 90',
  });
  pgm.addConstraint('libraries', 'libraries_max_active_loans_check', {
    check: 'max_active_loans BETWEEN 1 AND 50',
  });
  pgm.createTable('staff_invitations', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    library_id: { type: 'uuid', notNull: true, references: 'libraries(id)', onDelete: 'CASCADE' },
    email: { type: 'varchar(320)', notNull: true },
    role: { type: 'varchar(24)', notNull: true },
    token_hash: { type: 'varchar(64)', notNull: true, unique: true },
    invited_by_user_id: { type: 'uuid', notNull: true, references: 'users(id)', onDelete: 'CASCADE' },
    expires_at: { type: 'timestamptz', notNull: true },
    accepted_at: { type: 'timestamptz' },
    revoked_at: { type: 'timestamptz' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
  });
  pgm.addConstraint('staff_invitations', 'staff_invitations_role_check', {
    check: "role IN ('librarian', 'staff')",
  });
  pgm.createIndex('staff_invitations', ['library_id', 'created_at'], {
    name: 'staff_invitations_library_created_idx',
  });
  pgm.createIndex('staff_invitations', ['library_id', 'email'], {
    name: 'staff_invitations_pending_email_idx',
    where: 'accepted_at IS NULL AND revoked_at IS NULL',
  });
}

export async function down(pgm) {
  pgm.dropTable('staff_invitations');
  pgm.dropConstraint('libraries', 'libraries_max_active_loans_check');
  pgm.dropConstraint('libraries', 'libraries_loan_period_days_check');
  pgm.dropColumns('libraries', ['contact_email', 'loan_period_days', 'max_active_loans', 'allow_renewals']);
}
