import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_SSL: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  DATABASE_SSL_REJECT_UNAUTHORIZED: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  DATABASE_IDLE_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  DATABASE_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(1).optional(),
  INTASEND_PUBLISHABLE_KEY: z.string().min(1).optional(),
  INTASEND_SECRET_KEY: z.string().min(1).optional(),
  INTASEND_WEBHOOK_CHALLENGE: z.string().min(24).optional(),
  APP_BASE_URL: z.string().url().optional(),
}).superRefine((value, context) => {
  if (value.NODE_ENV === 'production' && !value.CORS_ORIGINS.trim()) {
    context.addIssue({
      code: 'custom',
      path: ['CORS_ORIGINS'],
      message: 'Set CORS_ORIGINS to the exact Vercel frontend origin in production.',
    });
  }
  if (Boolean(value.INTASEND_PUBLISHABLE_KEY) !== Boolean(value.INTASEND_SECRET_KEY)) {
    context.addIssue({ code: 'custom', path: ['INTASEND_PUBLISHABLE_KEY'], message: 'IntaSend publishable and secret keys must be configured together.' });
  }
  if (Boolean(value.SUPABASE_URL) !== Boolean(value.SUPABASE_PUBLISHABLE_KEY)) {
    context.addIssue({
      code: 'custom',
      path: ['SUPABASE_URL'],
      message: 'SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be configured together.',
    });
  }
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    .join('; ');
  throw new Error(`Invalid backend environment: ${details}`);
}

export const env = Object.freeze({
  ...parsed.data,
  corsOrigins: parsed.data.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean),
});
