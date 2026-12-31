import Link from 'next/link';

export function AssignmentNotice() {
  return (
    <section className="assignment-notice" aria-label="Compliance assignments">
      <strong>Your compliance assignments haven’t been configured yet.</strong>
      <p>Ask your workspace owner to connect your account to your records. You can still use <Link href="/tasks">My tasks</Link>.</p>
    </section>
  );
}
