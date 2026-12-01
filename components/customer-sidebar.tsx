import { type ComponentProps } from 'react';
import { AppSidebar } from '@/components/app-sidebar';
import { getPersonalAttentionCount } from '@/lib/personal-attention';

/** Every customer page gets the same personal count, independent of its filters. */
export async function CustomerSidebar(props: Omit<ComponentProps<typeof AppSidebar>, 'personalAttentionCount'>) {
  return <AppSidebar {...props} personalAttentionCount={await getPersonalAttentionCount()} />;
}
