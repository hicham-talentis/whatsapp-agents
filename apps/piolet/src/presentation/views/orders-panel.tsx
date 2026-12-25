import { Card, DataTable, Mono } from '@agents/ui';
import { maskPhone } from '@agents/whatsapp';
import type { Order } from '../../application/ports';
import { euros } from '../../domain/catalog';
import { fmt } from './format';

export function OrdersPanel({ orders }: { orders: Order[] }) {
  return (
    <Card id="orders" eyebrow="Réservations" title="Commandes confirmées">
      <DataTable
        caption="Commandes confirmées"
        rows={orders}
        rowKey={(o) => o.id}
        empty="Aucune commande pour l’instant."
        columns={[
          { header: 'Commande', cell: (o) => <Mono>{o.number}</Mono>, width: '110px' },
          {
            header: 'Date',
            cell: (o) => <span className="muted">{fmt(o.createdAt)}</span>,
            width: '150px',
          },
          { header: 'Client', cell: (o) => maskPhone(o.phone), width: '160px' },
          {
            header: 'Détail',
            cell: (o) => o.lines.map((l) => `${l.pieces} × ${l.ref}`).join(', '),
          },
          { header: 'Total', cell: (o) => euros(o.totalCents), width: '110px' },
        ]}
      />
    </Card>
  );
}
