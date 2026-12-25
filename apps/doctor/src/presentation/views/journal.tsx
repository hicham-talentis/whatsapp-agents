import { Card, DataTable } from '@agents/ui';
import type { AuditEvent } from '../../application/ports';
import { reasonLabel } from '../../domain/replies';
import { fmt } from './format';

export function Journal({ events }: { events: AuditEvent[] }) {
  return (
    <Card id="journal" eyebrow="Traçabilité" title="Journal">
      <DataTable
        caption="Journal"
        rows={events}
        rowKey={(e) => e.id}
        empty="Rien pour l’instant."
        columns={[
          {
            header: 'Date',
            cell: (e) => <span className="muted">{fmt(e.at)}</span>,
            width: '150px',
          },
          { header: 'Événement', cell: (e) => reasonLabel(e.kind), width: '260px' },
          { header: 'Détail', cell: (e) => e.detail },
        ]}
      />
    </Card>
  );
}
