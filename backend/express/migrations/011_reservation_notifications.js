export async function up(pgm) {
  pgm.addColumn('notifications', {
    reservation_id: { type: 'uuid', references: 'book_reservations(id)', onDelete: 'CASCADE' },
  });
  pgm.dropConstraint('notifications', 'notifications_type_check');
  pgm.addConstraint('notifications', 'notifications_type_check', {
    check: "notification_type IN ('due_soon', 'due_today', 'overdue', 'reservation_requested', 'reservation_ready', 'reservation_expired', 'reservation_cancelled')",
  });
  pgm.createIndex('notifications', ['library_id', 'recipient_user_id', 'reservation_id', 'notification_type', 'scheduled_for'], {
    name: 'notifications_reservation_unique',
    unique: true,
    where: 'reservation_id IS NOT NULL',
  });
}

export async function down(pgm) {
  pgm.dropIndex('notifications', ['library_id', 'recipient_user_id', 'reservation_id', 'notification_type', 'scheduled_for'], {
    name: 'notifications_reservation_unique',
  });
  pgm.dropConstraint('notifications', 'notifications_type_check');
  pgm.addConstraint('notifications', 'notifications_type_check', {
    check: "notification_type IN ('due_soon', 'due_today', 'overdue')",
  });
  pgm.dropColumn('notifications', 'reservation_id');
}
