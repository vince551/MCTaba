export async function up(pgm) {
  pgm.createTable('readers', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    library_id: { type: 'uuid', notNull: true, references: 'libraries(id)', onDelete: 'CASCADE' },
    name: { type: 'varchar(120)', notNull: true },
    email: { type: 'varchar(180)' },
    type: { type: 'varchar(32)', notNull: true, default: 'community' },
    status: { type: 'varchar(24)', notNull: true, default: 'active' },
    created_by: { type: 'uuid', references: 'users(id)', onDelete: 'SET NULL' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
  });
  pgm.addConstraint('readers', 'readers_status_check', {
    check: "status IN ('active', 'inactive', 'suspended')",
  });
  pgm.createIndex('readers', ['library_id', 'created_at'], { name: 'readers_library_created_idx' });
  pgm.createIndex('readers', ['library_id', 'lower(email)'], {
    name: 'readers_library_email_unique',
    unique: true,
    where: 'email IS NOT NULL',
  });

  pgm.createTable('loans', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    library_id: { type: 'uuid', notNull: true, references: 'libraries(id)', onDelete: 'CASCADE' },
    copy_id: { type: 'uuid', notNull: true, references: 'book_copies(id)', onDelete: 'RESTRICT' },
    reader_id: { type: 'uuid', notNull: true, references: 'readers(id)', onDelete: 'RESTRICT' },
    checked_out_by: { type: 'uuid', references: 'users(id)', onDelete: 'SET NULL' },
    due_at: { type: 'timestamptz', notNull: true },
    returned_at: { type: 'timestamptz' },
    status: { type: 'varchar(20)', notNull: true, default: 'active' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
  });
  pgm.addConstraint('loans', 'loans_status_check', {
    check: "status IN ('active', 'returned')",
  });
  pgm.createIndex('loans', ['library_id', 'status', 'due_at'], { name: 'loans_library_status_due_idx' });
  pgm.createIndex('loans', 'copy_id', {
    name: 'loans_one_active_per_copy_unique',
    unique: true,
    where: "status = 'active'",
  });
}

export async function down(pgm) {
  pgm.dropTable('loans');
  pgm.dropTable('readers');
}
