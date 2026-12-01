import { type ComplianceItem, displayState, isWorkQueueItem, itemIsOverdue } from '@/lib/compliance';

type AttentionTask = { status: string; archived_at?: string | null };

/** All inputs are already scoped to a workspace and the selected owners. */
export function summarizeAttention<T extends AttentionTask>(items: ComplianceItem[], tasks: T[], today: string) {
  const activeItems = items.filter((item) => !item.archived_at);
  const complianceWork = activeItems.filter((item) => isWorkQueueItem(item, today));
  const openTasks = tasks.filter((task) => task.status === 'open' && !task.archived_at);
  const overdueCompliance = activeItems.filter((item) => itemIsOverdue(item, today));
  const dueSoonCompliance = activeItems.filter((item) => !itemIsOverdue(item, today) && displayState(item, today) === 'Due');
  const cardIds = new Set([...overdueCompliance, ...dueSoonCompliance].map((item) => item.id));
  const workIds = new Set(complianceWork.map((item) => item.id));
  return {
    complianceWork, openTasks, overdueCompliance, dueSoonCompliance,
    total: complianceWork.length + openTasks.length,
    deferredCardCount: [...cardIds].filter((id) => !workIds.has(id)).length,
    additionalWorkCount: complianceWork.filter((item) => !cardIds.has(item.id)).length
  };
}
