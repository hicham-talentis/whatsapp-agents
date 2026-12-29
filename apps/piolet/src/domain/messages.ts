import { euros, m2, type LineError, type QuoteLine } from './catalog';

/** Every text the customer can receive. Prices only ever come from computed quote lines. */

const pieces = (n: number) => `${n} pièce${n > 1 ? 's' : ''}`;

function lineText(l: QuoteLine): string {
  const base = `${l.name} (${l.ref}), ${pieces(l.pieces)} à ${euros(l.unitPriceCents)} chacune`;
  if (l.requestedM2 !== null && l.coveredM2 !== null) {
    return `${base}, soit ${m2(l.coveredM2)} pour ${m2(l.requestedM2)} demandés`;
  }
  return base;
}

export function quoteText(q: {
  number: number;
  supersedes: number | null;
  lines: QuoteLine[];
  totalCents: number;
}): string {
  const head = q.supersedes
    ? `Devis ${q.number} • Remplace le devis ${q.supersedes}.`
    : `Devis ${q.number}.`;
  const lines = q.lines.map((l) => lineText(l) + '.');
  return [
    head,
    ...lines,
    `Total à payer ${euros(q.totalCents)}.`,
    `Pour commander, écrivez ou dites « Je valide le devis ${q.number} ». Vous pouvez aussi modifier la demande ou répondre « Annuler ».`,
  ].join('\n');
}

export function confirmedText(o: {
  orderNumber: string;
  quoteNumber: number;
  totalCents: number;
}): string {
  return `Votre commande est confirmée ! Commande ${o.orderNumber} (devis ${o.quoteNumber}), total ${euros(o.totalCents)}. Le matériel est réservé à votre nom.`;
}

/** A sent text without its amounts: the model gets the history, never the prices. */
export function withoutPrices(text: string): string {
  const amount = String.raw`\d[\d ]*,\d{2} €`;
  return text
    .replace(new RegExp(` à ${amount} chacune`, 'g'), '')
    .replace(new RegExp(`\n?Total à payer ${amount}\.`, 'g'), '')
    .replace(new RegExp(`, total ${amount}`, 'g'), '')
    .replace(new RegExp(amount, 'g'), '…');
}

export function lineErrorsText(errors: LineError[]): string {
  return errors
    .map((e) => {
      if (e.kind === 'insufficient_stock') {
        return e.stock === 0
          ? `${e.name} (${e.ref}) est en rupture de stock.`
          : `Il ne reste que ${pieces(e.stock)} de ${e.name} (${e.ref}) pour ${e.pieces} demandées.`;
      }
      if (e.kind === 'unknown_product')
        return `Le produit ${e.ref} n’existe pas dans notre catalogue.`;
      return `La quantité demandée pour ${e.ref} n’est pas valable.`;
    })
    .join('\n');
}

export const texts = {
  heard: (t: string) => `🎙️ J’ai compris : « ${t} »`,
  voiceFailed:
    'Je n’ai pas pu écouter la note vocale. Pouvez-vous l’envoyer à nouveau ou l’écrire ?',
  unsupported:
    'Je lis les messages écrits et les notes vocales. Dites-moi ce qu’il vous faut, par exemple « 7 m² de plaques standard ».',
  help: 'Dites-moi ce qu’il vous faut, par exemple « 7 m² de plaques standard » ou « 5 plaques hydrofuges grand format ».',
  notUnderstood:
    'Je n’ai pas bien compris. Indiquez le produit et la quantité, par exemple « 7 m² de plaques standard » ou « 5 plaques hydrofuges grand format ».',
  noQuote:
    'Il n’y a pas de devis en cours. Dites-moi ce qu’il vous faut, par exemple « 7 m² de plaques standard ».',
  sayExact: (n: number) =>
    `Pour confirmer, écrivez ou dites exactement « Je valide le devis ${n} ».`,
  unclear: (n: number) =>
    `Je n’ai rien commandé ni annulé. Pour confirmer, écrivez ou dites exactement « Je valide le devis ${n} ». Vous pouvez aussi modifier la demande ou répondre « Annuler ».`,
  superseded: (old: number, current: number) =>
    `Le devis ${old} a été remplacé par le devis ${current}. Pour commander, écrivez ou dites « Je valide le devis ${current} ».`,
  unknownQuote: (n: number, current: number) =>
    `Je ne trouve pas de devis ${n}. Le devis en cours est le devis ${current}.`,
  expired: (n: number) =>
    `Le devis ${n} n’est plus valable (plus de 24 h). Renvoyez votre demande pour un nouveau devis à jour.`,
  alreadyConfirmed: (n: number, order: string) =>
    `Le devis ${n} est déjà confirmé : commande ${order}.`,
  cancelled: (n: number) =>
    `Le devis ${n} est annulé. Rien n’est réservé. Dites-moi si vous voulez autre chose.`,
  stockChanged: (detail: string) =>
    `Le stock a changé depuis votre devis :\n${detail}\nRien n’est réservé. Voulez-vous un nouveau devis ?`,
  busy: 'Un instant, je finis de traiter votre message précédent.',
} as const;
