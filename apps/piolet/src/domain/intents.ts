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

/**
 * "7", "7,5", "sept", "vingt-cinq", "quatre-vingt-dix", "deux cents" → number.
 * Words that do not form one French number ("deux trois") → null: never guess a quantity.
 */
export function readNumber(token: string): number | null {
  const t = strip(token).replace(/-/g, ' ');
  if (/^\d+([.,]\d+)?$/.test(t)) return Number(t.replace(',', '.'));
  const parts = t.split(' ').filter((p) => p !== 'et');
  if (parts.length === 0) return null;
  let total = 0;
  for (const part of parts) {
    const word = part === 'vingts' ? 'vingt' : part === 'cents' ? 'cent' : part;
    const value = WORDS[word];
    if (value === undefined) return null;
    const low = total % 100;
    if (word === 'cent') {
      if (total > 9) return null;
      total = (total || 1) * 100;
    } else if (word === 'vingt' && low === 4) {
      total += 76; // quatre-vingt(s)
    } else {
      const fits =
        value < 10
          ? low === 0 || (low >= 10 && low % 10 === 0)
          : value <= 16
            ? low === 0 || low === 60 || low === 80
            : low === 0;
      if (!fits) return null;
      total += value;
    }
  }
  return total;
}

const NUMBER = String.raw`(\d+(?:[.,]\d+)?|(?:(?:un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingts|vingt|trente|quarante|cinquante|soixante|cents|cent)(?:[\s-](?:et[\s-])?)?)+)`;

export type Commitment =
  { kind: 'validate'; number: number | null } | { kind: 'cancel' } | { kind: 'unclear' } | null;

/** Polite phrases, then single words, that may surround « je valide le devis N » without changing it. */
const POLITE = /\b(s il (vous|te) plait|d accord|c est (tout )?bon|tout de suite|bonne journee)\b/g;
const HARMLESS = new Set(
  (
    'je j on nous le la mon ma ce devis commande numero valide valider validez confirme confirmer confirmez ' +
    'ok okay oui parfait super tres bien bon bonjour bonsoir salut merci beaucoup svp stp ' +
    'alors donc et euh voila maintenant allez veux vais souhaite'
  ).split(' '),
);
const QUANTITY = new RegExp(
  String.raw`\b${NUMBER}\s*(m2|m²|metres? carres?|plaques?|pieces?|panneaux?)(?![a-z])`,
);

/**
 * "Je valide le devis 2", "je confirme le devis n° 2", "valider devis deux" → validate 2.
 * "ok je valide" → validate without number: the customer is asked for the exact phrase.
 * "Annuler", "annulez la commande" → cancel.
 * Anything around those words that could change their meaning (negation, question, condition,
 * second quote number…) → unclear: nothing is ordered or cancelled, the customer is asked again.
 * The rest, including a new quantity, is not a commitment and goes to the assistant.
 */
export function readCommitment(text: string): Commitment {
  const t = strip(text);
  const question = text.includes('?');
  const cancels =
    /^(annuler|annule|annulez|j annule|je veux annuler|annulation)\b/.test(t) ||
    /\bannul\w* (le|la|mon|ma) (devis|commande)\b/.test(t);
  if (cancels) {
    const negated = /\b(ne|n|pas)\b.*\bannul|\bannul\w* pas\b/.test(t);
    return question || negated ? { kind: 'unclear' } : { kind: 'cancel' };
  }

  if (!/\b(valide|valider|validez|confirme|confirmer|confirmez)\b/.test(t)) return null;
  const m = t.match(new RegExp(String.raw`devis\s*(?:n\s*o?\s*|numero\s*|no\s*)?\b${NUMBER}\b`));
  const around = (m ? t.replace(m[0], ' ') : t).replace(POLITE, ' ').replace(/[^a-z0-9²]+/g, ' ');
  const clean = around.split(' ').every((w) => w === '' || HARMLESS.has(w));
  if (question || !clean) return QUANTITY.test(around) ? null : { kind: 'unclear' };
  const n = m?.[1] ? readNumber(m[1].trim()) : null;
  return { kind: 'validate', number: n !== null && Number.isInteger(n) ? n : null };
}

/** "oui", "ok merci", "d'accord": agrees, but to what? Only meaningful with the previous message. */
export function isVagueYes(text: string): boolean {
  const t = strip(text)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return /^((oui|ok|okay|d accord|c est bon|parfait|super|ca marche|vas y|allez y|go)( |$))+((merci|svp|stp)( |$))*$/.test(
    t,
  );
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
