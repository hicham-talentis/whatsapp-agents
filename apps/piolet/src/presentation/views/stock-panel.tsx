import { Badge, Card, DataTable, Mono, PostButton } from '@agents/ui';
import { euros, m2, type Product } from '../../domain/catalog';

/** Live catalog: what the assistant quotes from, and what confirmed orders decrement. */
export function StockPanel({ products, initial }: { products: Product[]; initial: Product[] }) {
  const start = new Map(initial.map((p) => [p.ref, p.stock]));
  return (
    <Card
      id="stock"
      eyebrow="Catalogue"
      title="Stock"
      description="Le stock baisse seulement quand un client valide son devis."
      action={<PostButton action="/admin/stock/reset">Remettre le stock initial</PostButton>}
    >
      <DataTable
        caption="Stock"
        rows={products}
        rowKey={(p) => p.ref}
        empty="Catalogue vide."
        columns={[
          { header: 'Réf.', cell: (p) => <Mono>{p.ref}</Mono>, width: '80px' },
          { header: 'Produit', cell: (p) => p.name },
          { header: 'Format', cell: (p) => m2(p.areaM2), width: '100px' },
          { header: 'Prix', cell: (p) => `${euros(p.unitPriceCents)} / plaque`, width: '150px' },
          {
            header: 'Stock',
            width: '150px',
            cell: (p) => {
              const reserved = (start.get(p.ref) ?? p.stock) - p.stock;
              return (
                <>
                  <Badge
                    tone={p.stock === 0 ? 'danger' : p.stock < 5 ? 'warning' : 'neutral'}
                  >{`${p.stock} plaques`}</Badge>
                  {reserved > 0 ? <span className="muted">{` −${reserved}`}</span> : null}
                </>
              );
            },
          },
        ]}
      />
    </Card>
  );
}
