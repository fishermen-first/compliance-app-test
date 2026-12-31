'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import type { ComponentProps } from 'react';

export function RecordLink({ href, id, ...props }: ComponentProps<typeof Link> & { href: string }) {
  const path = usePathname();
  const query = useSearchParams().toString();
  const anchor = id ?? 'record-' + href.split('/').pop();
  const origin = path + (query ? '?' + query : '') + '#' + anchor;
  return <Link {...props} id={anchor} href={href + '?from=' + encodeURIComponent(origin)} />;
}
