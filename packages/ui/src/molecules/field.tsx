import type { InputHTMLAttributes, ReactNode } from 'react';
import { Input } from '../atoms/input';
import { Label } from '../atoms/text';

/** Label + input + optional hint. */
export function Field({
  id,
  label,
  hint,
  children,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & {
  id: string;
  label: string;
  hint?: string;
  children?: ReactNode;
}) {
  return (
    <div className="field">
      <Label htmlFor={id}>{label}</Label>
      {children ?? <Input id={id} name={input.name ?? id} {...input} />}
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}
