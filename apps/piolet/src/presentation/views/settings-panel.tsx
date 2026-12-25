import { Card, DataTable, Mono } from '@agents/ui';

export interface SettingsView {
  phoneNumberId: string;
  quoteValidityHours: number;
  model: string | null;
  voice: boolean;
}

/** Read-only: these values come from the environment (see .env.example). */
export function SettingsPanel({ s }: { s: SettingsView }) {
  const rows = [
    { k: 'Numéro WhatsApp (Phone number ID)', v: <Mono>{s.phoneNumberId}</Mono> },
    { k: 'Validité d’un devis', v: `${s.quoteValidityHours} h` },
    { k: 'Compréhension', v: s.model ? <Mono>{s.model}</Mono> : 'Règles simples (aucune clé LLM)' },
    { k: 'Notes vocales', v: s.voice ? 'Transcrites' : 'Désactivées' },
  ];
  return (
    <Card
      id="settings"
      eyebrow="Configuration"
      title="Réglages"
      description="Modifiables dans le fichier .env, sans toucher au code."
    >
      <DataTable
        caption="Réglages"
        rows={rows}
        rowKey={(r) => r.k}
        empty=""
        columns={[
          { header: 'Réglage', cell: (r) => r.k, width: '320px' },
          { header: 'Valeur', cell: (r) => r.v },
        ]}
      />
    </Card>
  );
}
