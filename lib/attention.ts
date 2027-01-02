import { type ComplianceItem, expirationBucket, isWorkQueueItem } from '@/lib/compliance';

type AttentionTask = { status: string; archived_at?: string | null };

/** All inputs are already scoped to a workspace and the selected owners. */
export function summarizeAttention<T extends AttentionTask>(items: ComplianceItem[], tasks: T[], today: string) {
  const activeItems = items.filter((item) => !item.archived_at);
  const complianceWork = activeItems.filter((item) => isWorkQueueItem(item, today));
  const openTasks = tasks.filter((task) => task.status === 'open' && !task.archived_at);
  const deadlines: Record<'overdue' | 'today' | 'due', ComplianceItem[]> = { overdue: [], today: [], due: [] };
  for (const item of activeItems) {
    const bucket = expirationBucket(item, today);
    if (bucket && bucket !== 'later') deadlines[bucket].push(item);
  }
  const cardIds = new Set(Object.values(deadlines).flat().map((item) => item.id));
  const workIds = new Set(complianceWork.map((item) => item.id));
  return {
    complianceWork, openTasks, deadlines,
    total: complianceWork.length + openTasks.length,
    deferredCardCount: [...cardIds].filter((id) => !workIds.has(id)).length,
    additionalWorkCount: complianceWork.filter((item) => !cardIds.has(item.id)).length
  };
}
