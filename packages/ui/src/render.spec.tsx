import { Badge, Card, DataTable, Field, PageShell, renderPage, TypingIndicator } from './index';

describe('ui', () => {
  it('renders a page and escapes data', () => {
    const html = renderPage(
      <PageShell product="Test" title="Titre" flash={{ error: '<script>x</script>' }}>
        <Card id="c" title="Carte">
          <Field id="f" label="Nom" />
          <Badge tone="success">Envoyée</Badge>
          <DataTable
            columns={[{ header: 'A', cell: (r: { a: string }) => r.a }]}
            rows={[{ a: '<b>1</b>' }]}
            rowKey={(r) => r.a}
            empty="Vide"
          />
        </Card>
      </PageShell>,
    );
    expect(html.startsWith('<!doctype html><html lang="fr">')).toBe(true);
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&lt;b&gt;1&lt;/b&gt;');
    expect(html).not.toContain('<script>x');
    expect(html).toContain('badge badge-success');
  });

  it('keeps the typing label as data, never as script code', () => {
    const html = renderPage(<TypingIndicator label={'"><script>x'} />);
    expect(html).toContain('data-label="&quot;&gt;&lt;script&gt;x"');
    expect(html.match(/<script/g)).toHaveLength(1);
  });
});
