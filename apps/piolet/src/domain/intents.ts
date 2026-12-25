import type { RequestedItem } from './catalog';

/**
 * Deterministic reading of the messages that commit the customer. Validating and cancelling
 * never go through a model: a hallucination cannot place an order.
 */

const strip = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’'°]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const WORDS: Record<string, number> = {
  un: 1,
  une: 1,
  deux: 2,
  trois: 3,
  quatre: 4,
  cinq: 5,
  six: 6,
  sept: 7,
  huit: 8,
  neuf: 9,
  dix: 10,
  onze: 11,
  douze: 12,
  treize: 13,
  quatorze: 14,
  quinze: 15,
  seize: 16,
  vingt: 20,
  trente: 30,
  quarante: 40,
  cinquante: 50,
  soixante: 60,
  cent: 100,
};

/** "7", "7,5", "sept", "vingt-cinq", "dix sept" → number. */
export function readNumber(token: string): number | null {
  const t = strip(token).replace(/-/g, ' ');
  if (/^\d+([.,]\d+)?$/.test(t)) return Number(t.replace(',', '.'));
  const parts = t.split(' ').filter((p) => p !== 'et');
  if (parts.length === 0 || parts.some((p) => !(p in WORDS))) return null;
  return parts.reduce((sum, p) => sum + WORDS[p]!, 0);
}

const NUMBER = String.raw`(\d+(?:[.,]\d+)?|(?:(?:un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingt|trente|quarante|cinquante|soixante|cent)(?:[\s-](?:et[\s-])?)?)+)`;

export type Commitment = { kind: 'validate'; number: number | null } | { kind: 'cancel' } | null;

/**
 * "Je valide le devis 2", "je confirme le devis n° 2", "valider devis deux" → validate 2.
 * "oui", "ok", "je valide" → validate without number: the customer is asked for the exact phrase.
 * "Annuler", "annulez la commande" → cancel. Anything else (including "non, finalement…") is not
 * a commitment and goes to the assistant.
 */
export function readCommitment(text: string): Commitment {
  const t = strip(text);
  if (
    /^(annuler|annule|annulez|j annule|je veux annuler|annulation)\b/.test(t) ||
    /\bannul\w* (le|la|mon|ma) (devis|commande)\b/.test(t)
  ) {
    return { kind: 'cancel' };
  }
  const validates = /\b(valide|valider|validez|confirme|confirmer|confirmez)\b/.test(t);
  if (!validates) return null;
  const m = t.match(new RegExp(String.raw`devis\s*(?:n\s*o?\s*|numero\s*|no\s*)?\b${NUMBER}\b`));
  const n = m?.[1] ? readNumber(m[1].trim()) : null;
  return { kind: 'validate', number: n !== null && Number.isInteger(n) ? n : null };
}

export type ParsedRequest =
  | { kind: 'request'; items: RequestedItem[] }
  | { kind: 'ambiguous'; question: string }
  | { kind: 'unknown' };

/**
 * Fallback reader used when the language model is not configured or not reachable.
 * It understands one product per message, which covers the exercise's journey.
 */
export function parseRequest(text: string): ParsedRequest {
  const t = strip(text);
  let ref: string | null = null;
  if (/\bstd\b|standard/.test(t)) ref = 'STD';
  else if (/\bmini\b|compact|petit format/.test(t)) ref = 'MINI';
  else if (/\bhyd\b|hydrofuge/.test(t)) {
    if (/grand/.test(t) || /\bhyd\b/.test(t)) ref = 'HYD';
    else
      return {
        kind: 'ambiguous',
        question: 'Plaque hydrofuge grand format (HYD, 3 m²) ou compacte (MINI, 1,5 m²) ?',
      };
  }

  const qty = t.match(
    new RegExp(
      String.raw`\b${NUMBER}\s*(m2|m²|m 2|metres? carres?|metre carre|plaques?|pieces?|panneaux?)?(?![a-z])`,
    ),
  );
  if (!ref)
    return qty
      ? {
          kind: 'ambiguous',
          question:
            'Quelle plaque voulez-vous : standard, hydrofuge grand format ou hydrofuge compacte ?',
        }
      : { kind: 'unknown' };
  if (!qty?.[1])
    return { kind: 'ambiguous', question: 'Quelle quantité vous faut-il (en pièces ou en m²) ?' };
  const quantity = readNumber(qty[1].trim());
  if (quantity === null) return { kind: 'unknown' };
  const unit = qty[2] && /^m/.test(qty[2]) ? 'm2' : 'piece';
  return { kind: 'request', items: [{ ref, quantity, unit }] };
}
