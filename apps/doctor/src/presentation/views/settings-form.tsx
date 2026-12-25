import { Button, Card, Field } from '@agents/ui';
import type { Settings } from '../../application/ports';

/** The doctor's WhatsApp number: changed here, never in the code. */
export function SettingsForm({ settings }: { settings: Settings | null }) {
  return (
    <Card id="settings" eyebrow="Configuration" title="Numéro WhatsApp du cabinet">
      <form method="post" action="/admin/settings" className="form-grid">
        <Field
          id="doctorName"
          label="Nom affiché"
          required
          defaultValue={settings?.doctorName ?? ''}
        />
        <Field
          id="displayPhone"
          label="Numéro du cabinet"
          required
          defaultValue={settings ? `+${settings.displayPhone}` : ''}
          placeholder="+212 5 22 00 00 00"
        />
        <Field
          id="phoneNumberId"
          label="Phone number ID (Meta)"
          required
          inputMode="numeric"
          defaultValue={settings?.phoneNumberId ?? ''}
        />
        <Field
          id="alertPhone"
          label="WhatsApp d’alerte"
          hint="Facultatif : prévenu quand un message est bloqué."
          defaultValue={settings?.alertPhone ? `+${settings.alertPhone}` : ''}
        />
        <div className="form-action">
          <Button>Enregistrer</Button>
        </div>
      </form>
    </Card>
  );
}
