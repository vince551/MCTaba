const apiUrl = process.env.MCTABA_API_URL?.replace(/\/$/, '');
const secret = process.env.CRON_SECRET;

if (!apiUrl || !secret) {
  console.error('MCTABA_API_URL and CRON_SECRET are required.');
  process.exit(1);
}

const response = await fetch(`${apiUrl}/internal/jobs/due-reminders`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' },
  signal: AbortSignal.timeout(30_000),
});

const body = await response.json().catch(() => ({}));
if (!response.ok) {
  console.error(`Reminder job failed (${response.status}): ${body.error || 'Unknown error'}`);
  process.exit(1);
}

console.log(`Reminder job completed. Created ${body.generated} new reminders.`);
