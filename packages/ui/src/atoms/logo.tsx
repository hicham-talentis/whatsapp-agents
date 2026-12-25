/** Neutral mark: a small triangle, the product name next to it. */
export function Wordmark({ name, href = '/' }: { name: string; href?: string }) {
  return (
    <a className="wordmark" href={href}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 2 15 14H1z" fill="currentColor" />
      </svg>
      {name}
    </a>
  );
}
