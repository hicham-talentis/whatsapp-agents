import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'ghost' | 'danger';

export function Button({
  variant = 'primary',
  size,
  children,
  type = 'submit',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: 'sm';
  children: ReactNode;
}) {
  const cls = ['btn', `btn-${variant}`, size === 'sm' ? 'btn-sm' : ''].filter(Boolean).join(' ');
  return (
    <button type={type} className={cls} {...rest}>
      {children}
    </button>
  );
}

/** A link styled as a button (same variants). */
export function ButtonLink({
  variant = 'ghost',
  size,
  href,
  children,
  newTab,
}: {
  variant?: ButtonVariant;
  size?: 'sm';
  href: string;
  children: ReactNode;
  newTab?: boolean;
}) {
  const cls = ['btn', `btn-${variant}`, size === 'sm' ? 'btn-sm' : ''].filter(Boolean).join(' ');
  return (
    <a className={cls} href={href} {...(newTab ? { target: '_blank', rel: 'noopener' } : {})}>
      {children}
    </a>
  );
}
