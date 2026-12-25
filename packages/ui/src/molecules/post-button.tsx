import type { ReactNode } from 'react';
import { Button, type ButtonVariant } from '../atoms/button';

/** One-click action as a tiny form: works without JavaScript. */
export function PostButton({
  action,
  fields = {},
  variant = 'ghost',
  children,
}: {
  action: string;
  fields?: Record<string, string>;
  variant?: ButtonVariant;
  children: ReactNode;
}) {
  return (
    <form method="post" action={action} style={{ display: 'inline' }}>
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <Button variant={variant} size="sm">
        {children}
      </Button>
    </form>
  );
}
