import Link from 'next/link';

export function RecordScope({ mine, personalHref, allHref }: { mine: boolean; personalHref: string; allHref: string }) {
  return (
    <nav className="cdash-scope record-scope" aria-label="Record scope">
      <Link className={mine ? 'active' : ''} aria-current={mine ? 'page' : undefined} href={personalHref}>My records</Link>
      <Link className={!mine ? 'active' : ''} aria-current={!mine ? 'page' : undefined} href={allHref}>All records</Link>
    </nav>
  );
}
