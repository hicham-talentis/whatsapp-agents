import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/** Server-side render of a full page. React escapes every value: no HTML injection from data. */
export function renderPage(page: ReactElement): string {
  return '<!doctype html>' + renderToStaticMarkup(page);
}
