import { runReminderJob } from '@/lib/reminder-job';

export const maxDuration = 300;
export const runtime = 'nodejs';

export async function GET(request: Request) {
  return runReminderJob(request, false);
}
