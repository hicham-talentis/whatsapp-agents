import { maskPhone } from '@agents/whatsapp';
import { Badge, Card, DataTable } from '@agents/ui';
import type { InboundRecord, PatientView } from '../../application/ports';
import { reasonLabel } from '../../domain/replies';
import { fmt } from './format';

/** Messages stopped by a check: nothing left for them, a human decides. */
export function ReviewList({
  review,
  patients,
}: {
  review: InboundRecord[];
  patients: PatientView[];
}) {
  if (review.length === 0) return null;
  const refs = new Map(patients.map((p) => [p.id, p.ref]));
  return (
    <Card
      id="review"
      eyebrow="Sécurité"
      title={`À vérifier (${review.length})`}
      description="Rien n’est parti pour ces messages. Contactez le patient si besoin."
    >
      <DataTable
        caption="Messages à vérifier"
        rows={review}
        rowKey={(r) => r.id}
        empty=""
        columns={[
          { header: 'Reçu', cell: (r) => fmt(r.receivedAt), width: '150px' },
          {
            header: 'Patient',
            cell: (r) => refs.get(r.patientId ?? '') ?? maskPhone(r.fromPhone),
            width: '140px',
          },
          {
            header: 'Raison',
            cell: (r) => <Badge tone="warning">{reasonLabel(r.reason ?? '')}</Badge>,
          },
        ]}
      />
    </Card>
  );
}
