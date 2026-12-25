import { Badge, PageShell, renderPage } from '@agents/ui';
import type { AuditEvent, InboundRecord, PatientView, Settings } from '../../application/ports';
import { Journal } from './journal';
import { PatientsPanel } from './patients-panel';
import { ReviewList } from './review-list';
import { SettingsForm } from './settings-form';
import { SimulatorPanel, type SimulatorData } from './simulator-panel';

export interface AdminPageProps {
  settings: Settings | null;
  patients: PatientView[];
  review: InboundRecord[];
  events: AuditEvent[];
  flash: { ok?: string; error?: string };
  simulator: SimulatorData | null;
}

export function AdminPage(p: AdminPageProps) {
  return (
    <PageShell
      product="Cabinet"
      eyebrow="Exercice 2"
      title="Ordonnances par WhatsApp"
      intro="Le patient envoie son résultat d’analyse en PDF. S’il porte bien son identifiant, l’ordonnance que vous avez autorisée lui revient dans la même conversation, une seule fois."
      meta={
        p.simulator ? (
          <Badge tone="warning">Mode simulation</Badge>
        ) : (
          <Badge tone="success">WhatsApp connecté</Badge>
        )
      }
      flash={p.flash}
    >
      <ReviewList review={p.review} patients={p.patients} />
      <PatientsPanel patients={p.patients} />
      {p.simulator ? <SimulatorPanel sim={p.simulator} patients={p.patients} /> : null}
      <SettingsForm settings={p.settings} />
      <Journal events={p.events} />
    </PageShell>
  );
}

export const adminPage = (props: AdminPageProps) => renderPage(<AdminPage {...props} />);
