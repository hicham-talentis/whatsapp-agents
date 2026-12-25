import type { ReactNode } from 'react';
import { Wordmark } from '../atoms/logo';
import { Eyebrow } from '../atoms/text';
import { Flash } from '../molecules/flash';
import { styles } from '../styles';

/** Page frame: head, sticky top bar, centered column, page title and flash message. */
export function PageShell({
  product,
  title,
  eyebrow,
  intro,
  meta,
  flash,
  children,
}: {
  product: string;
  title: string;
  eyebrow?: string;
  intro?: ReactNode;
  meta?: ReactNode;
  flash?: { ok?: string; error?: string };
  children: ReactNode;
}) {
  return (
    <html lang="fr">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{`${title} · ${product}`}</title>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500&family=Geist+Mono:wght@400;500&display=swap"
        />
        <style dangerouslySetInnerHTML={{ __html: styles }} />
      </head>
      <body>
        <header className="topbar">
          <Wordmark name={product} href="/admin" />
          {meta ? <div className="meta">{meta}</div> : null}
        </header>
        <main className="container">
          <div className="page-head">
            {eyebrow ? <Eyebrow>{eyebrow}</Eyebrow> : null}
            <h1>{title}</h1>
            {intro ? <p>{intro}</p> : null}
          </div>
          <div className="stack">
            {flash?.ok ? <Flash tone="success">{flash.ok}</Flash> : null}
            {flash?.error ? <Flash tone="danger">{flash.error}</Flash> : null}
            {children}
          </div>
        </main>
      </body>
    </html>
  );
}
