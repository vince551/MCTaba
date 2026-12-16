export async function up(pgm) {
  pgm.addColumn('users', { trial_used_at: { type: 'timestamptz' } });
  pgm.createTable('subscriptions', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    library_id: { type: 'uuid', notNull: true, references: 'libraries(id)', onDelete: 'CASCADE', unique: true },
    owner_user_id: { type: 'uuid', notNull: true, references: 'users(id)', onDelete: 'RESTRICT' },
    status: { type: 'varchar(24)', notNull: true, default: 'awaiting_payment' },
    payment_status: { type: 'varchar(24)', notNull: true, default: 'not_started' },
    provider: { type: 'varchar(24)' },
    billing_cycle: { type: 'varchar(16)', notNull: true, default: 'monthly' },
    amount_minor: { type: 'integer' },
    currency: { type: 'varchar(3)', notNull: true, default: 'KES' },
    trial_started_at: { type: 'timestamptz' },
    trial_ends_at: { type: 'timestamptz' },
    current_period_start: { type: 'timestamptz' },
    current_period_end: { type: 'timestamptz' },
    last_payment_ref: { type: 'varchar(180)' },
    last_invoice_id: { type: 'varchar(180)' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
  });
  pgm.addConstraint('subscriptions', 'subscriptions_status_check', { check: "status IN ('trialing', 'active', 'awaiting_payment', 'expired', 'canceled', 'suspended')" });
  pgm.addConstraint('subscriptions', 'subscriptions_payment_status_check', { check: "payment_status IN ('not_started', 'not_required', 'pending', 'paid', 'failed')" });
  pgm.addConstraint('subscriptions', 'subscriptions_billing_cycle_check', { check: "billing_cycle IN ('weekly', 'monthly', 'yearly')" });
  pgm.createIndex('subscriptions', ['status', 'current_period_end'], { name: 'subscriptions_status_period_end_idx' });
  pgm.createTable('subscription_payments', {
    api_ref: { type: 'varchar(180)', primaryKey: true },
    library_id: { type: 'uuid', notNull: true, references: 'libraries(id)', onDelete: 'CASCADE' },
    owner_user_id: { type: 'uuid', notNull: true, references: 'users(id)', onDelete: 'RESTRICT' },
    provider: { type: 'varchar(24)', notNull: true, default: 'daraja' },
    checkout_id: { type: 'varchar(180)' },
    merchant_request_id: { type: 'varchar(80)' },
    invoice_id: { type: 'varchar(180)' },
    billing_cycle: { type: 'varchar(16)', notNull: true },
    amount_minor: { type: 'integer', notNull: true },
    currency: { type: 'varchar(3)', notNull: true, default: 'KES' },
    status: { type: 'varchar(20)', notNull: true, default: 'pending' },
    provider_state: { type: 'varchar(80)' },
    provider_reference: { type: 'varchar(180)' },
    verified_at: { type: 'timestamptz' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
  });
  pgm.addConstraint('subscription_payments', 'subscription_payments_status_check', { check: "status IN ('pending', 'paid', 'failed', 'canceled')" });
  pgm.addConstraint('subscription_payments', 'subscription_payments_cycle_check', { check: "billing_cycle IN ('weekly', 'monthly', 'yearly')" });
  pgm.createIndex('subscription_payments', ['library_id', 'created_at'], { name: 'subscription_payments_library_created_idx' });
  pgm.createIndex('subscription_payments', 'invoice_id', { name: 'subscription_payments_invoice_unique', unique: true, where: 'invoice_id IS NOT NULL' });
  pgm.createIndex('subscription_payments', 'checkout_id', { name: 'subscription_payments_checkout_unique', unique: true, where: 'checkout_id IS NOT NULL' });
}
export async function down(pgm) {
  pgm.dropTable('subscription_payments');
  pgm.dropTable('subscriptions');
  pgm.dropColumn('users', 'trial_used_at');
}
