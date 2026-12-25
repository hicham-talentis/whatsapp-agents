import { maskPhone } from '@agents/whatsapp';
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  DataTable,
  Field,
  FileInput,
  Muted,
  PostButton,
  type Tone,
} from '@agents/ui';
import type { PatientView } from '../../application/ports';
import { fmt } from './format';

type Rx = PatientView['prescriptions'][number];

const delivery: Record<string, { label: string; tone: Tone }> = {
  PENDING: { label: 'Envoi en cours', tone: 'neutral' },
  SENT: { label: 'Envoyée', tone: 'success' },
  FAILED: { label: 'Échec', tone: 'danger' },
  UNKNOWN: { label: 'Envoi incertain', tone: 'danger' },
};

function RxState({ rx }: { rx: Rx }) {
  if (rx.delivery) {
    const d = delivery[rx.delivery.status]!;
    return (
      <Badge tone={d.tone}>
        {d.label}
        {rx.delivery.status === 'SENT' ? ` · ${fmt(rx.delivery.updatedAt)}` : ''}
      </Badge>
    );
  }
  return rx.authorizedAt ? (
    <Badge tone="success">Autorisée</Badge>
  ) : (
    <Badge tone="warning">Non autorisée</Badge>
  );
}

function RxItem({ rx }: { rx: Rx }) {
  const d = rx.delivery;
  return (
    <div style={{ display: 'grid', gap: 8, padding: '4px 0 12px' }}>
      <div className="actions">
        <b style={{ fontWeight: 500 }}>{rx.filename}</b>
        <RxState rx={rx} />
      </div>
      <div className="actions">
        <ButtonLink size="sm" href={`/admin/prescriptions/${rx.id}/file`} newTab>
          Voir
        </ButtonLink>
        {!d || d.status !== 'SENT' ? (
          <PostButton
            action={`/admin/prescriptions/${rx.id}/authorize`}
            fields={{ authorized: rx.authorizedAt ? '0' : '1' }}
          >
            {rx.authorizedAt ? 'Retirer l’autorisation' : 'Autoriser l’envoi'}
          </PostButton>
        ) : null}
        {d && (d.status === 'FAILED' || d.status === 'UNKNOWN') ? (
          <PostButton action={`/admin/deliveries/${d.id}/resend`} variant="primary">
            Renvoyer
          </PostButton>
        ) : null}
        {!d ? (
          <PostButton action={`/admin/prescriptions/${rx.id}/delete`} variant="danger">
            Supprimer
          </PostButton>
        ) : null}
      </div>
    </div>
  );
}

/** Patients, their prescriptions and what happened to each one. */
export function PatientsPanel({ patients }: { patients: PatientView[] }) {
  return (
    <Card
      id="patients"
      eyebrow="Ordonnances"
      title="Patients et ordonnances"
      description="Une ordonnance ne part que si vous l’avez autorisée, et une seule fois."
    >
      <DataTable
        caption="Patients"
        rows={patients}
        rowKey={(p) => p.id}
        empty="Aucun patient."
        columns={[
          {
            header: 'Patient',
            width: '200px',
            cell: (p) => (
              <div style={{ display: 'grid', gap: 2 }}>
                <span className="eyebrow">{p.ref}</span>
                <span>{p.fullName}</span>
                <Muted>{maskPhone(p.phone)}</Muted>
              </div>
            ),
          },
          {
            header: 'Ordonnances',
            cell: (p) => (
              <div>
                {p.prescriptions.length === 0 ? (
                  <Muted>Aucune ordonnance.</Muted>
                ) : (
                  p.prescriptions.map((rx) => <RxItem key={rx.id} rx={rx} />)
                )}
                <form
                  method="post"
                  action={`/admin/patients/${p.id}/prescriptions`}
                  encType="multipart/form-data"
                  className="actions"
                  style={{ marginTop: 8 }}
                >
                  <label className="sr-only" htmlFor={`file-${p.id}`}>
                    Ordonnance PDF pour {p.ref}
                  </label>
                  <FileInput id={`file-${p.id}`} name="file" accept="application/pdf" required />
                  <Button variant="ghost" size="sm">
                    Déposer
                  </Button>
                </form>
              </div>
            ),
          },
        ]}
      />
      <form method="post" action="/admin/patients" className="form-grid" style={{ marginTop: 20 }}>
        <Field
          id="ref"
          label="Identifiant patient"
          required
          placeholder="P03"
          hint="Celui imprimé sur le résultat."
        />
        <Field id="fullName" label="Nom" required />
        <Field id="phone" label="WhatsApp" required placeholder="+212 6 00 00 00 00" />
        <div className="form-action">
          <Button>Ajouter le patient</Button>
        </div>
      </form>
    </Card>
  );
}
