import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.js';
import { healthRouter } from './routes/health.js';
import { dashboardRouter } from './routes/dashboard.js';
import { insightsRouter } from './routes/insights.js';
import { jobsRouter } from './routes/jobs.js';
import { auditRouter } from './routes/audit.js';
import { authRouter } from './routes/auth.js';
import { librariesRouter } from './routes/libraries.js';
import { booksRouter } from './routes/books.js';
import { readersRouter } from './routes/readers.js';
import { circulationRouter } from './routes/circulation.js';
import { attendanceRouter } from './routes/attendance.js';
import { reservationsRouter } from './routes/reservations.js';
import { billingRouter, handleMpesaCallback } from './routes/billing.js';
import { readerPortalRouter } from './routes/reader-portal.js';
import { workspaceRouter } from './routes/workspace.js';
import { requireSupabaseUser } from './middleware/require-supabase-user.js';
import { subscriptionGate } from './middleware/subscription-gate.js';

export const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    // Permit server-to-server requests and platform health probes without an Origin header.
    if (!origin || env.corsOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('Origin is not allowed by CORS.'));
  },
}));
app.use(express.json({ limit: '1mb' }));

app.get('/', (_request, response) => {
  response.status(200).json({ service: 'libryvo-api', status: 'online' });
});

app.use('/health', healthRouter);
app.use('/internal/jobs', jobsRouter);
app.post('/webhooks/mpesa', handleMpesaCallback);
app.use('/auth', authRouter);
app.use('/libraries', librariesRouter);
app.use('/api', requireSupabaseUser);
app.use('/api/libraries/:libraryId', subscriptionGate);
app.use('/api', readerPortalRouter);
app.use('/api', workspaceRouter);
app.use('/api', dashboardRouter);
app.use('/api', insightsRouter);
app.use('/api', auditRouter);
app.use('/api', booksRouter);
app.use('/api', readersRouter);
app.use('/api', circulationRouter);
app.use('/api', attendanceRouter);
app.use('/api', reservationsRouter);
app.use('/api', billingRouter);

app.use((_request, response) => {
  response.status(404).json({ error: 'Route not found.' });
});

app.use((error, _request, response, _next) => {
  if (error.message === 'Origin is not allowed by CORS.') {
    return response.status(403).json({ error: 'This origin is not allowed.' });
  }
  if (error instanceof SyntaxError && 'body' in error) {
    return response.status(400).json({ error: 'Request body contains invalid JSON.' });
  }
  console.error('Unhandled API error:', error.message);
  return response.status(500).json({ error: 'An unexpected server error occurred.' });
});
