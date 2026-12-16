export async function up(pgm) {
  pgm.createTable('notifications', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    library_id: { type: 'uuid', notNull: true, references: 'libraries(id)', onDelete: 'CASCADE' },
    recipient_user_id: { type: 'uuid', notNull: true, references: 'users(id)', onDelete: 'CASCADE' },
    loan_id: { type: 'uuid', references: 'loans(id)', onDelete: 'CASCADE' },
    notification_type: { type: 'varchar(32)', notNull: true },
    title: { type: 'varchar(180)', notNull: true },
    message: { type: 'text', notNull: true },
    scheduled_for: { type: 'date', notNull: true, default: pgm.func('CURRENT_DATE') },
    read_at: { type: 'timestamptz' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
  });
  pgm.addConstraint('notifications', 'notifications_type_check', {
    check: "notification_type IN ('due_soon', 'due_today', 'overdue')",
  });
  pgm.createIndex('notifications', ['recipient_user_id', 'created_at'], {
    name: 'notifications_recipient_created_idx',
  });
  pgm.createIndex('notifications', ['library_id', 'recipient_user_id', 'loan_id', 'notification_type', 'scheduled_for'], {
    name: 'notifications_daily_loan_unique',
    unique: true,
  });
}

export async function down(pgm) {
  pgm.dropTable('notifications');
}
