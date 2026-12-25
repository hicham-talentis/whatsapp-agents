export function Flash({ tone, children }: { tone: 'success' | 'danger'; children: string }) {
  return (
    <div className={`flash flash-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      <b aria-hidden="true">{tone === 'success' ? '✓' : '!'}</b>
      <span>{children}</span>
    </div>
  );
}
