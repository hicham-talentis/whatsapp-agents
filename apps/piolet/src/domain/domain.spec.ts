import { buildLines, euros, INITIAL_CATALOG, piecesFor } from './catalog';
import { parseRequest, readCommitment, readNumber } from './intents';
import { confirmedText, quoteText } from './messages';

const STD = INITIAL_CATALOG[0]!;
const MINI = INITIAL_CATALOG[2]!;

describe('catalog', () => {
  it('rounds a surface up to whole boards', () => {
    expect(piecesFor({ ref: 'STD', quantity: 7, unit: 'm2' }, STD)).toBe(3);
    expect(piecesFor({ ref: 'STD', quantity: 6, unit: 'm2' }, STD)).toBe(2);
    expect(piecesFor({ ref: 'MINI', quantity: 4.5, unit: 'm2' }, MINI)).toBe(3);
    expect(piecesFor({ ref: 'STD', quantity: 4, unit: 'piece' }, STD)).toBe(4);
  });

  it('merges lines of the same product, prices them and checks stock', () => {
    const r = buildLines(
      [
        { ref: 'STD', quantity: 7, unit: 'm2' },
        { ref: 'STD', quantity: 2, unit: 'piece' },
      ],
      INITIAL_CATALOG,
    );
    expect(r).toMatchObject({ ok: true, totalCents: 5 * 920 });
    expect(r.ok && r.lines).toHaveLength(1);
  });

  it('refuses unknown products, bad quantities and missing stock', () => {
    const r = buildLines(
      [
        { ref: 'XXL', quantity: 1, unit: 'piece' },
        { ref: 'STD', quantity: 2.5, unit: 'piece' },
        { ref: 'HYD', quantity: 13, unit: 'piece' },
      ],
      INITIAL_CATALOG,
    );
    expect(r.ok).toBe(false);
    expect(!r.ok && r.errors.map((e) => e.kind)).toEqual([
      'unknown_product',
      'invalid_quantity',
      'insufficient_stock',
    ]);
  });

  it('formats euros the French way', () => {
    expect(euros(7400)).toBe('74,00 €');
    expect(euros(123456)).toBe('1 234,56 €');
  });
});

describe('intents', () => {
  it('reads numbers in digits and words', () => {
    expect(readNumber('7')).toBe(7);
    expect(readNumber('7,5')).toBe(7.5);
    expect(readNumber('sept')).toBe(7);
    expect(readNumber('vingt-cinq')).toBe(25);
    expect(readNumber('vingt et un')).toBe(21);
  });

  it.each([
    ['Je valide le devis 2', { kind: 'validate', number: 2 }],
    ['je valide le devis deux', { kind: 'validate', number: 2 }],
    ['Je confirme le devis n° 3', { kind: 'validate', number: 3 }],
    ['ok je valide', { kind: 'validate', number: null }],
    ['Annuler', { kind: 'cancel' }],
    ['annulez la commande svp', { kind: 'cancel' }],
    ['Non, finalement cinq plaques hydrofuges grand format', null],
    ['oui', null],
  ])('commitment in %p', (text, expected) => {
    expect(readCommitment(text)).toEqual(expected);
  });

  it.each([
    [
      'Il me faut sept mètres carrés de plaques standard',
      { kind: 'request', items: [{ ref: 'STD', quantity: 7, unit: 'm2' }] },
    ],
    [
      'Non, finalement cinq plaques hydrofuges grand format',
      { kind: 'request', items: [{ ref: 'HYD', quantity: 5, unit: 'piece' }] },
    ],
    ['10 m2 de compactes', { kind: 'request', items: [{ ref: 'MINI', quantity: 10, unit: 'm2' }] }],
  ])('request in %p', (text, expected) => {
    expect(parseRequest(text)).toEqual(expected);
  });

  it('asks instead of guessing', () => {
    expect(parseRequest('5 plaques hydrofuges').kind).toBe('ambiguous');
    expect(parseRequest('des plaques standard').kind).toBe('ambiguous');
    expect(parseRequest('bonjour').kind).toBe('unknown');
  });
});

describe('messages', () => {
  it('writes the quote in the format of the brief', () => {
    const built = buildLines([{ ref: 'HYD', quantity: 5, unit: 'piece' }], INITIAL_CATALOG);
    if (!built.ok) throw new Error('unexpected');
    const text = quoteText({
      number: 2,
      supersedes: 1,
      lines: built.lines,
      totalCents: built.totalCents,
    });
    expect(text).toBe(
      [
        'Devis 2 • Remplace le devis 1.',
        'Plaque hydrofuge grand format (HYD), 5 pièces à 14,80 € chacune.',
        'Total à payer 74,00 €.',
        'Pour commander, écrivez ou dites « Je valide le devis 2 ». Vous pouvez aussi modifier la demande ou répondre « Annuler ».',
      ].join('\n'),
    );
    expect(confirmedText({ orderNumber: 'CMD-0001', quoteNumber: 2, totalCents: 7400 })).toMatch(
      /^Votre commande est confirmée !/,
    );
  });
});
