import { Badge, PageShell, renderPage } from '@agents/ui';
import type { Order } from '../../application/ports';
import type { Product } from '../../domain/catalog';
import { OrdersPanel } from './orders-panel';
import { SettingsPanel, type SettingsView } from './settings-panel';
import { SimulatorPanel, type SimulatorData } from './simulator-panel';
import { StockPanel } from './stock-panel';

export interface AdminPageProps {
  products: Product[];
  initial: Product[];
  orders: Order[];
  settings: SettingsView;
  flash: { ok?: string; error?: string };
  simulator: SimulatorData | null;
}

export function AdminPage(p: AdminPageProps) {
  return (
    <PageShell
      product="PIOLET"
      eyebrow="Exercice 1"
      title="Commandes par WhatsApp"
      intro="Le client écrit ou envoie une note vocale. L’assistant comprend la demande, calcule le devis à partir du catalogue et du stock, et ne réserve qu’après « Je valide le devis N »."
      meta={
        p.simulator ? (
          <Badge tone="warning">Mode simulation</Badge>
        ) : (
          <Badge tone="success">WhatsApp connecté</Badge>
        )
      }
      flash={p.flash}
    >
      {p.simulator ? <SimulatorPanel sim={p.simulator} /> : null}
      <StockPanel products={p.products} initial={p.initial} />
      <OrdersPanel orders={p.orders} />
      <SettingsPanel s={p.settings} />
    </PageShell>
  );
}

export const adminPage = (props: AdminPageProps) => renderPage(<AdminPage {...props} />);
